/**
 * ============================================================================
 * GOOGLE CALENDAR BUSY-BLOCK & CLEAN PHONE-VIEW SYNC SCRIPT (v3 API EDITION)
 * ============================================================================
 *
 * WHAT THIS SCRIPT DOES:
 * 1. BUSY BLOCKING (Personal -> Work Primary):
 *    Reads events from shared personal/external calendars (`SOURCE_CALENDAR_IDS`)
 *    and creates merged, private "Busy" blocks on your primary work calendar
 *    so coworkers cannot double-book you.
 *
 * 2. CLEAN PHONE VIEW MIRROR (Work Primary -> Work Secondary Calendar):
 *    Optionally maintains a secondary calendar in your work account (e.g.,
 *    "Work (Phone View)") containing ONLY your real work meetings (excluding
 *    the personal "Busy" blocks), with location, details, video link and the
 *    attendee list (as text) copied over. On your phone, uncheck your primary work
 *    calendar and check "Work (Phone View)" so you never see duplicate events!
 *
 * ----------------------------------------------------------------------------
 * SETUP INSTRUCTIONS:
 * ----------------------------------------------------------------------------
 * 1. Open https://script.google.com/ and open your project.
 * 2. IMPORTANT — ENABLE THE v3 CALENDAR SERVICE:
 *    - In the left sidebar, click "+" next to "Services".
 *    - Select "Google Calendar API" (keep Identifier as `Calendar`).
 *    - Click "Add".
 * 3. Paste this entire file into `Code.gs` and save.
 * 4. Configure `SOURCE_CALENDAR_IDS` and `ENABLE_PHONE_VIEW_MIRROR` in `CONFIG`.
 *
 * ----------------------------------------------------------------------------
 * PHONE SETUP (WHEN `ENABLE_PHONE_VIEW_MIRROR: true`):
 * ----------------------------------------------------------------------------
 * 1. Run `syncBusyBlocks` once with `DRY_RUN: false` so the script creates and
 *    populates your `Work (Phone View)` secondary calendar.
 * 2. Open the Google Calendar app on your phone.
 * 3. Tap the Menu (hamburger icon) -> under your Work account, UNCHECK your
 *    primary work calendar and CHECK `Work (Phone View)`.
 *    (If you don't see `Work (Phone View)` right away, tap Settings -> your
 *    Work account -> tap "Show more" -> tap `Work (Phone View)` -> toggle "Sync" on).
 *
 * ----------------------------------------------------------------------------
 * AUTOMATING WITH TRIGGERS:
 * ----------------------------------------------------------------------------
 * 1. In the left sidebar of Apps Script, click the "Triggers" (clock) icon.
 * 2. Click "+ Add Trigger" (bottom right) and configure:
 *    - Choose which function to run: `syncBusyBlocks`
 *    - Select event source: "Time-driven"
 *    - Select type of time based trigger: "Minutes timer"
 *    - Select minute interval: "Every 15 minutes" (or "Every 30 minutes")
 * 3. Click "Save".
 *
 * ----------------------------------------------------------------------------
 * HOW TO UNINSTALL / WIPE ALL CREATED BLOCKS:
 * ----------------------------------------------------------------------------
 * 1. Delete or disable your time-driven trigger first.
 * 2. Set `DRY_RUN: false` (or `true` to preview) and save.
 * 3. Select `removeAllSyncedBlocks` in the top toolbar dropdown and click "Run".
 *    (Wipes both the "Busy" blocks on Primary and mirrored events on Phone View).
 * ============================================================================
 */

const CONFIG = {
  // Email addresses or Calendar IDs of the shared calendars to pull busy times from
  SOURCE_CALENDAR_IDS: [
    'joachim.hill@gmail.com',
    'joachim@pelo.tech'
  ],

  // Target calendar ID ('primary' targets your main work calendar)
  TARGET_CALENDAR_ID: 'primary',

  // How many days ahead to sync
  DAYS_IN_FUTURE: 21,

  // How many days back to look when cleaning up expired blocks
  PAST_DAYS_TO_CLEAN: 7,

  // How many hours a finished event's Busy block and Phone View mirror are kept
  // before being removed (so a meeting that runs long doesn't vanish mid-call).
  // Keep this below PAST_DAYS_TO_CLEAN * 24, or older ones will never be cleaned up.
  KEEP_PAST_HOURS: 6,

  // Set to true to treat "Maybe" (Tentative) RSVP events as Busy; false to ignore them
  INCLUDE_MAYBE_EVENTS: false,

  // Set to true to treat unresponded ("Awaiting RSVP") invites as Busy; false to ignore them
  INCLUDE_UNRESPONDED_EVENTS: true,

  // --------------------------------------------------------------------------
  // CLEAN PHONE VIEW MIRROR CONFIGURATION
  // --------------------------------------------------------------------------
  // Set to true to mirror real work events onto a dedicated secondary calendar
  ENABLE_PHONE_VIEW_MIRROR: true,

  // Name of the secondary calendar in your work account (auto-created if missing)
  PHONE_VIEW_CALENDAR_NAME: 'Work (Phone View)',

  // --------------------------------------------------------------------------
  // APPEARANCE & TAGGING
  // --------------------------------------------------------------------------
  // Title, description & color shown ONLY to you on your primary work calendar
  // (Coworkers always just see "Busy" because visibility is set to private).
  // Color '8' is Graphite (Muted Gray). Set to null to use default calendar color.
  BLOCK_TITLE: 'Busy',
  BLOCK_DESCRIPTION: 'Auto-generated busy placeholder',
  BLOCK_COLOR_ID: '8',

  // Metadata key/values used to identify events created by this script
  TAG_KEY: 'managed_by',
  TAG_VALUE: 'calendar_busy_sync_script',
  PHONE_MIRROR_TAG_VALUE: 'calendar_phone_mirror_script',

  // --------------------------------------------------------------------------
  // RATE LIMIT & SAFETY CONTROLS
  // --------------------------------------------------------------------------
  // Delay (in ms) between calendar write calls to avoid Google API rate limits
  WRITE_SLEEP_MS: 250,

  // Maximum number of events to create/delete in a single sync run (removeAllSyncedBlocks has no limit).
  MAX_WRITES_PER_RUN: 50,

  // Set to true to preview actions in the Execution Log without modifying calendars
  DRY_RUN: false
};

/**
 * Main entrypoint: Orchestrates locking, Busy-Block syncing, and Phone-View mirroring.
 */
function syncBusyBlocks() {
  withScriptLock('syncBusyBlocks', () => {
    const now = new Date();
    const cleanStart = addDays(now, -CONFIG.PAST_DAYS_TO_CLEAN);
    const syncEnd = addDays(now, CONFIG.DAYS_IN_FUTURE);

    // Events that ended before this are dropped from both the Busy blocks and the mirror
    const keepFrom = new Date(now.getTime() - CONFIG.KEEP_PAST_HOURS * 3600000);

    // Track total write operations across both steps to stay within quota
    const budget = { remaining: CONFIG.MAX_WRITES_PER_RUN };

    // One read of the primary calendar serves both steps: our Busy blocks + real work events
    const primaryEvents = listEvents(CONFIG.TARGET_CALENDAR_ID, cleanStart, syncEnd);

    // ========================================================================
    // STEP 1: Sync Personal Busy Blocks -> Primary Work Calendar
    // ========================================================================
    Logger.log('--- Step 1: Syncing Busy Blocks to Primary Calendar ---');
    const existingBlocks = primaryEvents.filter(isManagedBusyItem);
    const desiredBlocks = mergeIntervals(fetchBusySlotsFromSources(keepFrom, syncEnd)).map(toBusyBlock);

    deltaSync(CONFIG.TARGET_CALENDAR_ID, existingBlocks, desiredBlocks, busyKey, budget, 'BUSY');

    // ========================================================================
    // STEP 2: Sync Real Work Events -> Clean Phone View Calendar (if enabled)
    // ========================================================================
    if (CONFIG.ENABLE_PHONE_VIEW_MIRROR) {
      Logger.log(`--- Step 2: Syncing Real Work Events to "${CONFIG.PHONE_VIEW_CALENDAR_NAME}" ---`);
      // The calendar's time zone, not the script's: it is the one you change when you travel
      const timeZone = withRetry(() => Calendar.Calendars.get(CONFIG.TARGET_CALENDAR_ID)).timeZone;
      const workEvents = primaryEvents.filter(item => isRealWorkEvent(item, keepFrom, timeZone));
      syncPhoneViewMirror(workEvents, cleanStart, syncEnd, budget);
    }
  });
}

/**
 * Manual cleanup utility: Wipes all script-managed blocks across a wide window
 * (-30 days to +90 days) on both the primary calendar and the Phone View calendar.
 */
function removeAllSyncedBlocks() {
  withScriptLock('removeAllSyncedBlocks', () => {
    const now = new Date();
    const start = addDays(now, -Math.max(CONFIG.PAST_DAYS_TO_CLEAN, 30));
    const end = addDays(now, Math.max(CONFIG.DAYS_IN_FUTURE, 90));
    const budget = { remaining: Infinity }; // No next run to finish the job

    // Delta-syncing against an empty desired set deletes every managed event
    const busyBlocks = listTaggedEvents(CONFIG.TARGET_CALENDAR_ID, start, end, CONFIG.TAG_VALUE);
    deltaSync(CONFIG.TARGET_CALENDAR_ID, busyBlocks, [], busyKey, budget, 'BUSY');

    const phoneCalId = findPhoneViewCalendarId();
    if (phoneCalId) {
      const mirrors = listTaggedEvents(phoneCalId, start, end, CONFIG.PHONE_MIRROR_TAG_VALUE);
      deltaSync(phoneCalId, mirrors, [], mirrorKey, budget, 'MIRROR');
    }
  });
}

// ============================================================================
// PART 1: BUSY BLOCK SYNC FUNCTIONS (Personal -> Work Primary)
// ============================================================================

/**
 * Checks if an event on the primary calendar is a Busy block created by this script.
 */
function isManagedBusyItem(item) {
  return item.extendedProperties?.shared?.[CONFIG.TAG_KEY] === CONFIG.TAG_VALUE;
}

/**
 * Busy blocks are identified by their exact time range.
 */
function busyKey(item) {
  return `${eventDate(item.start).getTime()}_${eventDate(item.end).getTime()}`;
}

/**
 * Builds the event resource for a busy block covering a merged time slot.
 */
function toBusyBlock(slot) {
  return {
    summary: CONFIG.BLOCK_TITLE,
    description: CONFIG.BLOCK_DESCRIPTION,
    ...(CONFIG.BLOCK_COLOR_ID ? { colorId: CONFIG.BLOCK_COLOR_ID } : {}),
    start: { dateTime: slot.start.toISOString() },
    end: { dateTime: slot.end.toISOString() },
    visibility: 'private',
    transparency: 'opaque',
    reminders: { useDefault: false, overrides: [] },
    extendedProperties: {
      shared: {
        [CONFIG.TAG_KEY]: CONFIG.TAG_VALUE
      }
    }
  };
}

/**
 * Reads all source calendars and returns an array of { start, end } busy slots.
 */
function fetchBusySlotsFromSources(start, syncEnd) {
  const slots = [];

  for (const calId of CONFIG.SOURCE_CALENDAR_IDS) {
    // A failed read must stop the run: treated as empty, it would delete that calendar's blocks
    for (const item of listEvents(calId, start, syncEnd).filter(isBusySourceEvent)) {
      slots.push({ start: eventDate(item.start), end: eventDate(item.end) });
    }
  }

  return slots;
}

/**
 * Decides whether a source calendar event should block out time.
 */
function isBusySourceEvent(item) {
  if (item.start.date) return false; // All-day event
  if (item.transparency === 'transparent') return false;
  if (item.eventType === 'workingLocation') return false;

  const status = selfResponse(item);
  if (status === 'declined') return false;
  if (!CONFIG.INCLUDE_MAYBE_EVENTS && status === 'tentative') return false;
  if (!CONFIG.INCLUDE_UNRESPONDED_EVENTS && status === 'needsAction') return false;

  return eventDate(item.end) - eventDate(item.start) >= 60000;
}

// ============================================================================
// PART 2: CLEAN PHONE VIEW MIRROR FUNCTIONS (Work Primary -> Phone View)
// ============================================================================

/**
 * Mirrors genuine work events onto the secondary Phone View calendar.
 * Mirrors are matched to their source event by ID and updated in place when the
 * content changes, so the mirror keeps its event ID (a delete + recreate makes the
 * event disappear on phones until the next refresh).
 */
function syncPhoneViewMirror(workEvents, cleanStart, syncEnd, budget) {
  const phoneCalId = findPhoneViewCalendarId() || (CONFIG.DRY_RUN ? null : createPhoneViewCalendar());
  if (!phoneCalId) {
    Logger.log(`[DRY RUN] Secondary calendar "${CONFIG.PHONE_VIEW_CALENDAR_NAME}" does not exist yet (will be auto-created when DRY_RUN is false).`);
  }

  const desiredMirrors = workEvents.map(toMirrorEvent);
  const existingMirrors = phoneCalId
    ? listTaggedEvents(phoneCalId, cleanStart, syncEnd, CONFIG.PHONE_MIRROR_TAG_VALUE)
    : [];

  const desiredMap = new Map(desiredMirrors.map(ev => [mirrorKey(ev), ev]));
  const counts = { kept: 0, updated: 0, deleted: 0, created: 0 };
  const errors = [];

  // One event Google rejects must not keep the rest off the phone; a rate limit stops the run
  const write = (count, logLine, fn) => {
    try {
      if (!tryWrite(budget, logLine, fn)) return false;
      counts[count]++;
    } catch (err) {
      if (isRateLimit(err)) throw err;
      Logger.log(`FAILED ${logLine}: ${err.message}`);
      errors.push(err.message);
    }
    return true;
  };

  // 1. Keep unchanged mirrors, update changed ones in place, delete the rest
  //    (source gone, duplicates, and legacy mirrors without a source ID)
  for (const ev of existingMirrors) {
    const srcId = mirrorKey(ev);
    const desired = desiredMap.get(srcId);

    if (!desired) {
      if (!write('deleted', `[DELETE MIRROR] ${describeEvent(ev)}`, () => Calendar.Events.remove(phoneCalId, ev.id))) break;
      continue;
    }

    if (mirrorSig(ev) === mirrorSig(desired)) {
      counts.kept++;
      if (CONFIG.DRY_RUN) {
        Logger.log(`[KEEP MIRROR]   ${describeEvent(ev)}`);
      }
    } else {
      // Full update (not patch) so stale fields can't linger, e.g. timed -> all-day
      if (!write('updated', `[UPDATE MIRROR] ${describeEvent(desired)}`, () => Calendar.Events.update(desired, phoneCalId, ev.id))) break;
    }
    desiredMap.delete(srcId);
  }

  // 2. Create whatever is still missing
  for (const ev of desiredMap.values()) {
    if (!write('created', `[CREATE MIRROR] ${describeEvent(ev)}`, () => Calendar.Events.insert(ev, phoneCalId))) break;
  }

  const modePrefix = CONFIG.DRY_RUN ? '[DRY RUN] ' : '';
  Logger.log(`${modePrefix}MIRROR sync complete — Kept: ${counts.kept}, Updated: ${counts.updated}, Created: ${counts.created}, Deleted: ${counts.deleted}`);

  // Fail the run at the end so Apps Script still reports it
  if (errors.length) throw new Error(`${errors.length} phone view write(s) failed; first: ${errors[0]}`);
}

/**
 * Real work events: not ended before `cutoff`, not our Busy blocks, not
 * working-location banners, and not declined.
 */
function isRealWorkEvent(item, cutoff, timeZone) {
  if (isManagedBusyItem(item)) return false;
  if (item.eventType === 'workingLocation') return false;
  if (selfResponse(item) === 'declined') return false;
  // All-day events end at midnight in the calendar's time zone, not UTC, so compare dates
  if (item.end.date) return item.end.date > Utilities.formatDate(cutoff, timeZone, 'yyyy-MM-dd');
  return eventDate(item.end) > cutoff;
}

/**
 * Mirrors are matched to their source event by the source's event ID.
 */
function mirrorKey(item) {
  return item.extendedProperties?.shared?.source_event_id;
}

/**
 * Content hash stored on a mirror; a mismatch means the source event changed.
 */
function mirrorSig(item) {
  return item.extendedProperties?.shared?.mirror_sig;
}

/**
 * Builds the Phone View copy of a work event, tagged with its source event ID and a
 * hash of its content so any change (title, time, location, details, attendees)
 * is detected and applied to the existing mirror.
 */
function toMirrorEvent(item) {
  const mirror = {
    summary: item.summary || '(No title)',
    description: mirrorDescription(item),
    location: item.location || '',
    ...(item.visibility ? { visibility: item.visibility } : {}), // Google rejects an undefined field
    start: item.start,
    end: item.end,
    reminders: { useDefault: false, overrides: [] } // Avoid double notifications on phone
  };

  mirror.extendedProperties = {
    shared: {
      [CONFIG.TAG_KEY]: CONFIG.PHONE_MIRROR_TAG_VALUE,
      source_event_id: item.id,
      mirror_sig: digest(JSON.stringify(mirror))
    }
  };
  return mirror;
}

/**
 * Video link + original details + attendee list. Attendees go in the text rather than
 * the `attendees` field, which would put the copy on their calendars.
 */
function mirrorDescription(item) {
  const description = item.description || '';
  const meetUri = item.hangoutLink || item.conferenceData?.entryPoints?.find(e => e.entryPointType === 'video')?.uri;
  const attendees = (item.attendees || [])
    .filter(a => !a.resource) // Rooms already show up in location
    .map(a => `• ${a.displayName ? `${a.displayName} <${a.email}>` : a.email}${a.organizer ? ' (organizer)' : ''}`)
    .sort(); // Google's order can change between reads, which would look like an edit

  return [
    meetUri && !description.includes(meetUri) ? `Video Call: ${meetUri}` : '',
    description,
    attendees.length ? `Attendees:\n${attendees.join('\n')}` : ''
  ].filter(Boolean).join('\n\n');
}

/**
 * Finds your own secondary Phone View calendar by name (not one a coworker shared), or
 * returns null if missing.
 */
function findPhoneViewCalendarId() {
  let pageToken = null;
  do {
    const list = withRetry(() => Calendar.CalendarList.list({ pageToken: pageToken }));
    const match = list.items?.find(c => c.summary === CONFIG.PHONE_VIEW_CALENDAR_NAME && c.accessRole === 'owner');
    if (match) return match.id;
    pageToken = list.nextPageToken;
  } while (pageToken);

  return null;
}

/**
 * Creates the secondary Phone View calendar and returns its ID.
 */
function createPhoneViewCalendar() {
  Logger.log(`Creating new secondary calendar: "${CONFIG.PHONE_VIEW_CALENDAR_NAME}"...`);
  const createdCal = withRetry(() => Calendar.Calendars.insert({
    summary: CONFIG.PHONE_VIEW_CALENDAR_NAME,
    description: 'Clean mirror of real work events (excludes personal busy blocks) for mobile viewing.',
    timeZone: Session.getScriptTimeZone()
  }));
  Utilities.sleep(CONFIG.WRITE_SLEEP_MS);
  return createdCal.id;
}

// ============================================================================
// PART 3: SHARED UTILITIES & HELPERS
// ============================================================================

/**
 * Acquires the script lock and runs `fn`, skipping if another run holds it.
 */
function withScriptLock(label, fn) {
  ensureAdvancedCalendarEnabled();

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    Logger.log('Another sync operation is already running. Skipping.');
    return;
  }

  if (CONFIG.DRY_RUN) {
    Logger.log(`=== DRY RUN: ${label} (no calendar changes will be made) ===`);
  }

  try {
    fn();
  } finally {
    lock.releaseLock();
  }
}

/**
 * Delta-syncs a calendar: keeps existing events whose key (via `keyOf`) is desired,
 * inserts any desired event resources still missing, then deletes the rest.
 * Creating before deleting means a moved block never leaves the time uncovered.
 */
function deltaSync(calendarId, existing, desired, keyOf, budget, label) {
  const desiredMap = new Map(desired.map(ev => [keyOf(ev), ev]));
  const stale = [];
  let kept = 0, deleted = 0, created = 0;

  // 1. Keep matches (first one wins, so duplicates count as stale)
  for (const ev of existing) {
    if (desiredMap.delete(keyOf(ev))) {
      kept++;
      if (CONFIG.DRY_RUN) {
        Logger.log(`[KEEP ${label}]   ${describeEvent(ev)}`);
      }
    } else {
      stale.push(ev);
    }
  }

  // 2. Create whatever is still missing
  for (const ev of desiredMap.values()) {
    if (!tryWrite(budget, `[CREATE ${label}] ${describeEvent(ev)}`, () => Calendar.Events.insert(ev, calendarId))) break;
    created++;
  }

  // 3. Delete everything that is no longer wanted
  for (const ev of stale) {
    if (!tryWrite(budget, `[DELETE ${label}] ${describeEvent(ev)}`, () => Calendar.Events.remove(calendarId, ev.id))) break;
    deleted++;
  }

  const modePrefix = CONFIG.DRY_RUN ? '[DRY RUN] ' : '';
  Logger.log(`${modePrefix}${label} sync complete — Kept: ${kept}, Created: ${created}, Deleted: ${deleted}`);
}

/**
 * Performs a single calendar write while honoring DRY_RUN and the write budget.
 * Returns false once the budget is exhausted so callers can stop.
 */
function tryWrite(budget, logLine, fn) {
  if (CONFIG.DRY_RUN) {
    Logger.log(logLine);
    return true;
  }

  if (budget.remaining <= 0) {
    Logger.log(`Reached MAX_WRITES_PER_RUN (${CONFIG.MAX_WRITES_PER_RUN}). Remaining writes deferred to next run.`);
    return false;
  }

  withRetry(fn);
  Logger.log(logLine);
  budget.remaining--;
  Utilities.sleep(CONFIG.WRITE_SLEEP_MS);
  return true;
}

/**
 * Lists all single events overlapping [start, end], following pagination.
 * (Cancelled events are excluded by default since `showDeleted` is false.)
 */
function listEvents(calendarId, start, end, extraOptions = {}) {
  const items = [];
  let pageToken = null;

  do {
    const response = withRetry(() => Calendar.Events.list(calendarId, {
      ...extraOptions,
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: true,
      maxResults: 250,
      pageToken: pageToken
    }));
    items.push(...(response.items || []));
    pageToken = response.nextPageToken;
  } while (pageToken);

  return items;
}

/**
 * Lists events tagged by this script (server-side `sharedExtendedProperty` filter).
 */
function listTaggedEvents(calendarId, start, end, tagValue) {
  return listEvents(calendarId, start, end, {
    sharedExtendedProperty: `${CONFIG.TAG_KEY}=${tagValue}`
  });
}

/**
 * Executes a Calendar API operation with exponential backoff if rate-limited.
 */
function withRetry(fn, maxRetries = 4) {
  let delayMs = 2000;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return fn();
    } catch (err) {
      if (!isRateLimit(err) || attempt === maxRetries) {
        throw err;
      }

      Logger.log(`Rate limit hit (attempt ${attempt}/${maxRetries}). Pausing ${delayMs / 1000}s before retrying...`);
      Utilities.sleep(delayMs);
      delayMs *= 2;
    }
  }
}

function isRateLimit(err) {
  const msg = err.message || '';
  return msg.includes('too many calendars or calendar events') ||
    msg.includes('Service invoked too many times') ||
    msg.includes('Rate Limit Exceeded') ||
    msg.includes('usage limits exceeded') || // Google's text for quotaExceeded
    msg.includes('quotaExceeded');
}

/**
 * Combines overlapping or back-to-back time slots.
 */
function mergeIntervals(intervals) {
  if (!intervals.length) return [];

  intervals.sort((a, b) => a.start - b.start);
  const merged = [{ ...intervals[0] }];

  for (const current of intervals.slice(1)) {
    const last = merged[merged.length - 1];

    if (current.start <= last.end) {
      last.end = new Date(Math.max(last.end, current.end));
    } else {
      merged.push({ ...current });
    }
  }

  return merged;
}

/**
 * Verifies that the Google Calendar Advanced Service is enabled.
 */
function ensureAdvancedCalendarEnabled() {
  if (typeof Calendar === 'undefined' || !Calendar.Events) {
    throw new Error(
      'Google Calendar API Service is not enabled! In the left sidebar, click "+" next to "Services", select "Google Calendar API", and click "Add".'
    );
  }
}

/**
 * The response status of the calendar this copy of the event lives on (if it's an attendee).
 */
function selfResponse(item) {
  return item.attendees?.find(a => a.self)?.responseStatus;
}

function addDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function digest(str) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, str, Utilities.Charset.UTF_8));
}

function eventDate(time) {
  return new Date(time.dateTime || time.date);
}

function describeEvent(ev) {
  return `"${ev.summary || '(No title)'}" (${formatRange(eventDate(ev.start), eventDate(ev.end))})`;
}

function formatRange(start, end) {
  const tz = Session.getScriptTimeZone();
  const dayStr = Utilities.formatDate(start, tz, 'EEE, MMM d, yyyy');
  const startStr = Utilities.formatDate(start, tz, 'h:mm a');
  const endStr = Utilities.formatDate(end, tz, 'h:mm a');
  return `${dayStr}: ${startStr} - ${endStr}`;
}
