// Tests syncBusyBlocks.gs against a fake Google Calendar; no network.
// Run: node tools/googlescripts/syncBusyBlocks.test.js [path to syncBusyBlocks.gs]   (also part of `nix flake check`)
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(process.argv[2] || path.join(__dirname, 'syncBusyBlocks.gs'), 'utf8');
const SOURCE = 'joachim.hill@gmail.com';
const PHONE = 'phone';

// calendars: { id: [events] }. reject(op, event) may return an error message for a call to fail with.
function run(calendars, reject = () => null, { now = new Date(), timeZone = 'UTC' } = {}) {
  const ops = [];
  let nextId = 1;
  const call = (op, calId, ev, apply) => {
    const message = reject(op, ev, calId);
    if (message) throw new Error(message);
    // Apps Script sends undefined fields too, and Google answers Bad Request
    if (Object.values(ev).includes(undefined)) throw new Error('Bad Request');
    if (op !== 'list') ops.push(`${op} ${calId} ${ev.summary}`);
    return apply();
  };
  const items = calId => (calendars[calId] ??= []);
  const context = {
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } },
    Logger: { log() {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Session: { getScriptTimeZone: () => 'UTC' },
    Utilities: {
      sleep() {},
      formatDate: (d, tz, format) => (format === 'yyyy-MM-dd' ? d.toLocaleDateString('en-CA', { timeZone: tz }) : d.toISOString()),
      computeDigest: (_, s) => crypto.createHash('md5').update(s).digest('hex'),
      base64Encode: s => s,
      DigestAlgorithm: {},
      Charset: {}
    },
    Calendar: {
      Calendars: { get: () => ({ timeZone }) },
      CalendarList: { list: () => ({
        items: [
          { id: 'coworker', summary: 'Work (Phone View)', accessRole: 'writer' },
          { id: PHONE, summary: 'Work (Phone View)', accessRole: 'owner' }
        ]
      }) },
      Events: {
        list: (calId, { sharedExtendedProperty: tag }) => call('list', calId, {}, () => ({
          items: items(calId).filter(e => !tag || `managed_by=${e.extendedProperties?.shared?.managed_by}` === tag)
        })),
        insert: (ev, calId) => call('insert', calId, ev, () => items(calId).push({ ...ev, id: `new${nextId++}` })),
        update: (ev, calId, id) => call('update', calId, ev, () => {
          calendars[calId] = items(calId).map(e => (e.id === id ? { ...ev, id } : e));
        }),
        remove: (calId, id) => call('remove', calId, items(calId).find(e => e.id === id), () => {
          calendars[calId] = items(calId).filter(e => e.id !== id);
        })
      }
    }
  };
  vm.runInNewContext(`${source}\nthis.sync = syncBusyBlocks;`, context);
  let error = null;
  try { context.sync(); } catch (e) { error = e; }
  return { ops, error };
}

const day = Math.ceil(Date.now() / 86400000 + 1) * 86400000; // Midnight UTC, one to two days ahead
const at = hour => ({ dateTime: new Date(day + hour * 3600000).toISOString() });
const event = (id, from, to) => ({ id, summary: id, start: at(from), end: at(to) });
const times = events => events.map(e => [e.start.dateTime, e.end.dateTime]);

const tests = {
  'overlapping and back-to-back events become one busy block'() {
    const cals = { [SOURCE]: [event('a', 9, 11), event('b', 10, 12), event('c', 12, 13), event('d', 15, 16)] };
    assert.ifError(run(cals).error);
    assert.deepEqual(times(cals.primary), [[at(9).dateTime, at(13).dateTime], [at(15).dateTime, at(16).dateTime]]);
    assert.deepEqual(run(cals).ops, [], 'a second run changes nothing');
  },

  'a failed calendar read deletes nothing'() {
    const cals = { [SOURCE]: [event('a', 9, 10)] };
    run(cals);
    const { ops, error } = run(cals, (op, _, calId) => (op === 'list' && calId === SOURCE ? 'Not Found' : null));
    assert.match(error.message, /Not Found/);
    assert.deepEqual(ops, []);
  },

  'a moved event gets its new block before the old one goes'() {
    const cals = { [SOURCE]: [event('a', 9, 10)] };
    run(cals);
    cals[SOURCE] = [event('a', 14, 15)];
    assert.deepEqual(run(cals).ops, ['insert primary Busy', 'remove primary Busy']);
  },

  'one rejected event does not stop the rest of the phone view'() {
    const cals = { primary: [event('a', 9, 10), event('bad', 10, 11), event('c', 11, 12)] };
    const { ops, error } = run(cals, (op, ev) => (op === 'insert' && ev.summary === 'bad' ? 'Invalid value' : null));
    assert.deepEqual(ops, ['insert phone a', 'insert phone c']);
    assert.match(error.message, /1 .*Invalid value/, 'the run still fails, so Google reports it');
  },

  'an all-day event stays on the phone until its day is over, plus KEEP_PAST_HOURS'() {
    const cals = { primary: [{ id: 'holiday', summary: 'holiday', start: { date: '2026-12-25' }, end: { date: '2026-12-26' } }] };
    const inLosAngeles = now => ({ now: new Date(now), timeZone: 'America/Los_Angeles' });
    assert.deepEqual(run(cals, undefined, inLosAngeles('2026-12-25T22:30:00-08:00')).ops, ['insert phone holiday']);
    assert.deepEqual(run(cals, undefined, inLosAngeles('2026-12-26T05:30:00-08:00')).ops, []);
    assert.deepEqual(run(cals, undefined, inLosAngeles('2026-12-26T06:30:00-08:00')).ops, ['remove phone holiday']);
  },

  'private events stay private on the phone view'() {
    const cals = { primary: [{ ...event('secret', 9, 10), visibility: 'private' }, event('open', 10, 11)] };
    run(cals);
    assert.deepEqual(cals[PHONE].map(e => e.visibility), ['private', undefined]);
    cals.primary.forEach(e => { e.location = 'Room 1'; });
    const { ops, error } = run(cals);
    assert.ifError(error);
    assert.deepEqual(ops, ['update phone secret', 'update phone open']);
  },

  'attendees in another order do not count as a change'() {
    const attendees = [{ email: 'a@example.com' }, { email: 'b@example.com', displayName: 'B' }];
    const cals = { primary: [{ ...event('a', 9, 10), attendees }] };
    run(cals);
    cals.primary[0].attendees = [...attendees].reverse();
    assert.deepEqual(run(cals).ops, []);
  },

  'a rate limit stops the phone view sync'() {
    for (const message of ['Rate Limit Exceeded', 'Calendar usage limits exceeded.']) {
      const cals = { primary: [event('a', 9, 10), event('b', 10, 11)] };
      let calls = 0;
      const { error } = run(cals, op => (op === 'insert' && ++calls ? message : null));
      assert.equal(error.message, message);
      assert.equal(calls, 4, 'only the first event is retried');
    }
  }
};

for (const [name, test] of Object.entries(tests)) {
  test();
  console.log(`PASS ${name}`);
}
