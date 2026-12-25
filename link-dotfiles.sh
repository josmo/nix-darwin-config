#!/usr/bin/env bash
# Symlink (or copy, per .dotfiles-copy) tracked dotfiles from $DOTFILES into $HOME. Invoked by the nix-darwin
# activation script as the primary user (not root). Expects DOTFILES,
# DOTFILES_REPO and DOTFILES_PUSH_URL in the environment.
set -euo pipefail

# Bootstrap: clone over HTTPS (no ssh-agent under sudo), then point pushes at SSH.
# GIT_CONFIG_GLOBAL=/dev/null keeps the user's https->ssh URL rewrite out of the clone.
if [ ! -d "$DOTFILES/.git" ]; then
  mkdir -p "$(dirname "$DOTFILES")"
  GIT_CONFIG_GLOBAL=/dev/null git clone "$DOTFILES_REPO" "$DOTFILES" \
    || { echo "warning: could not clone dotfiles (offline?); skipping" >&2; exit 0; }
  git -C "$DOTFILES" remote set-url --push origin "$DOTFILES_PUSH_URL"
fi

# Mirror every tracked path under home/ to the same path under $HOME; the rest of the
# repo (README, CI, .gitignore) is never linked.
# Tracked-only, so ignored/untracked files never land. Files are handled one by one,
# never whole ~/.config/<tool> dirs, so caches stay out of git.
# Default is a symlink; paths matching a glob in .dotfiles-copy are copied instead
# (for tools like apm that refuse symlinks). Copies are overwritten: repo wins.
copy_globs=$(grep -v -e '^#' -e '^$' "$DOTFILES/.dotfiles-copy" 2>/dev/null || true)
is_copy() {
  local p
  while IFS= read -r p; do
    # shellcheck disable=SC2053 # $p is a glob on purpose
    [ -n "$p" ] && [[ $1 == $p ]] && return 0  # unquoted $p = glob; * also matches /
  done <<< "$copy_globs"
  return 1
}

src="$DOTFILES/home"
# git in home/. quotePath=false: names with accents come out as they are, not escaped.
in_src() { git -C "$src" -c core.quotePath=false "$@"; }
in_src ls-files | while read -r f; do
  # Deleted without `git rm`: skip it. -L: a tracked symlink counts even if its target is missing.
  [ -e "$src/$f" ] || [ -L "$src/$f" ] || continue
  mkdir -p "$HOME/$(dirname "$f")"
  # A parent folder in $HOME links into the repo: this is the repo's own file, already in place.
  if [ "$HOME/$f" -ef "$src/$f" ] && [ ! -L "$HOME/$f" ]; then continue; fi
  if is_copy "$f"; then
    rm -f "$HOME/$f"  # never cp through a leftover symlink into the repo
    cp "$src/$f" "$HOME/$f"
  else
    # A real file here is the user's own, or an app replaced our link: keep its content.
    if [ -f "$HOME/$f" ] && [ ! -L "$HOME/$f" ] && ! cmp -s "$src/$f" "$HOME/$f"; then
      backup="$HOME/$f.before-dotfiles-$(date +%Y%m%d%H%M%S)"
      mv "$HOME/$f" "$backup"
      echo "kept your old $HOME/$f as $backup" >&2
    fi
    ln -sfn "$src/$f" "$HOME/$f"
  fi
done

# was_ours FILE: FILE is no longer in the repo, and its copy in $HOME has content the repo once
# had, so removing it loses nothing.
was_ours() {
  [ ! -e "$src/$1" ] && [ -z "$(in_src ls-files -- "$1")" ] || return 1
  [[ $(in_src log --format= --raw --no-abbrev -- "$1") == *"$(git hash-object "$HOME/$1")"* ]]
}

# Prune: for each file ever deleted from home/ (in history, or not committed yet), remove its
# link if it's broken and points into the repo, or its copy if nobody changed it.
{
  in_src log --no-renames --diff-filter=D --name-only --relative --format=
  in_src diff --no-renames --diff-filter=D --name-only --relative HEAD
} | sort -u | while read -r f; do
  if [ -L "$HOME/$f" ] && [ ! -e "$HOME/$f" ] && [[ $(readlink "$HOME/$f") == "$DOTFILES"/* ]]; then
    echo "removing stale link $HOME/$f"
    rm "$HOME/$f"
  elif [ -f "$HOME/$f" ] && [ ! -L "$HOME/$f" ] && is_copy "$f" && was_ours "$f"; then
    echo "removing stale copy $HOME/$f"
    rm "$HOME/$f"
  fi
done

# .zshrc sources both; the plugin is not in nixpkgs (zsh-fzf-tab is a different project). Oh My Zsh
# goes first: git only clones into a missing or empty folder. GIT_CONFIG_GLOBAL: as for the dotfiles.
omz="$HOME/.oh-my-zsh"
clone_missing() {
  [ -d "$2" ] || GIT_CONFIG_GLOBAL=/dev/null git clone --depth 1 "$1" "$2" \
    || echo "warning: could not clone $1" >&2
}
clone_missing https://github.com/ohmyzsh/ohmyzsh.git "$omz"
# Not without Oh My Zsh: the plugin would create its folder, and later runs would skip it.
if [ -d "$omz" ]; then
  clone_missing https://github.com/lincheney/fzf-tab-completion.git "$omz/custom/plugins/fzf-tab-completion"
fi
