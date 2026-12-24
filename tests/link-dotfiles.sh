#!/usr/bin/env bash
# Test for link-dotfiles.sh with a throwaway $HOME and dotfiles repo; no network.
# Run: bash tests/link-dotfiles.sh [path to link-dotfiles.sh]   (also part of `nix flake check`)
set -euo pipefail
script=${1:-$(dirname "$0")/../link-dotfiles.sh}
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
export HOME=$t/home DOTFILES=$t/dotfiles DOTFILES_REPO=unused DOTFILES_PUSH_URL=unused
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

fail() { echo "FAIL: $*" >&2; exit 1; }
dotgit() { git -C "$DOTFILES" -c user.name=t -c user.email=t@example.invalid "$@"; }
link() { bash "$script" || fail "$1: exit $?"; }

# The plugin folder exists, so nothing is cloned. There is no ~/.config.
mkdir -p "$HOME/.oh-my-zsh/custom/plugins/fzf-tab-completion" "$DOTFILES/home/.claude/agents" "$DOTFILES/home/.apm"
echo rc > "$DOTFILES/home/.zshrc"
echo a > "$DOTFILES/home/.claude/agents/a.md"
echo b > "$DOTFILES/home/.claude/agents/b.md"
echo apm > "$DOTFILES/home/.apm/apm.yml"
echo '.apm/*' > "$DOTFILES/.dotfiles-copy"
dotgit init -q
dotgit add -A
dotgit commit -qm init
echo untracked > "$DOTFILES/home/.untracked"

link "no ~/.config"
[ "$(readlink "$HOME/.zshrc")" = "$DOTFILES/home/.zshrc" ] || fail ".zshrc not linked"
[ -f "$HOME/.apm/apm.yml" ] && [ ! -L "$HOME/.apm/apm.yml" ] || fail "apm.yml not copied"
[ ! -e "$HOME/.untracked" ] || fail "untracked file linked"

# Deleted dotfiles lose their links, committed or not; broken links to elsewhere stay.
dotgit rm -q home/.claude/agents/a.md
dotgit commit -qm "remove a"
dotgit rm -q home/.claude/agents/b.md
ln -s /nonexistent "$HOME/.claude/agents/mine.md"
link "after git rm"
[ ! -L "$HOME/.claude/agents/a.md" ] || fail "link to a committed deletion kept"
[ ! -L "$HOME/.claude/agents/b.md" ] || fail "link to a staged deletion kept"
[ -L "$HOME/.claude/agents/mine.md" ] || fail "someone else's link removed"
[ -L "$HOME/.zshrc" ] || fail "live link removed"
echo "link-dotfiles: ok"
