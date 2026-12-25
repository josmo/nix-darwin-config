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

# Oh My Zsh and the plugin exist, so nothing is cloned. There is no ~/.config.
mkdir -p "$HOME/.oh-my-zsh/custom/plugins/fzf-tab-completion" "$DOTFILES/home/.claude/agents" "$DOTFILES/home/.apm"
echo rc > "$DOTFILES/home/.zshrc"
echo a > "$DOTFILES/home/.claude/agents/a.md"
echo b > "$DOTFILES/home/.claude/agents/b.md"
echo apm > "$DOTFILES/home/.apm/apm.yml"
echo c > "$DOTFILES/home/.café"
echo '.apm/*' > "$DOTFILES/.dotfiles-copy"
dotgit init -q
dotgit add -A
dotgit commit -qm init
echo untracked > "$DOTFILES/home/.untracked"

echo mine > "$HOME/.zshrc"  # the user's own file, from before the first run

link "no ~/.config"
[ "$(readlink "$HOME/.zshrc")" = "$DOTFILES/home/.zshrc" ] || fail ".zshrc not linked"
[ -f "$HOME/.apm/apm.yml" ] && [ ! -L "$HOME/.apm/apm.yml" ] || fail "apm.yml not copied"
[ "$(cat "$HOME/.café")" = c ] || fail "file with an accent not linked"
[ ! -e "$HOME/.untracked" ] || fail "untracked file linked"

# Deleted dotfiles lose their links, committed or not; broken links to elsewhere stay.
dotgit rm -q home/.claude/agents/a.md
dotgit commit -qm "remove a"
dotgit rm -q home/.claude/agents/b.md home/.café
ln -s /nonexistent "$HOME/.claude/agents/mine.md"
link "after git rm"
[ ! -L "$HOME/.claude/agents/a.md" ] || fail "link to a committed deletion kept"
[ ! -L "$HOME/.claude/agents/b.md" ] || fail "link to a staged deletion kept"
[ ! -L "$HOME/.café" ] || fail "link to a deleted file with an accent kept"
[ -L "$HOME/.claude/agents/mine.md" ] || fail "someone else's link removed"
[ -L "$HOME/.zshrc" ] || fail "live link removed"

# The user's own file was backed up on the first run, and the second run added no more backups.
backups=("$HOME"/.zshrc.before-dotfiles-*)
[ "${#backups[@]}" -eq 1 ] && [ "$(cat "${backups[0]}")" = mine ] || fail "want one backup of the old .zshrc: ${backups[*]}"

# Tracked files deleted without `git rm` do not stop the run; a copy in $HOME stays. A tracked
# symlink is linked even if its target is missing (it may be linked later in the same run).
rm "$DOTFILES/home/.apm/apm.yml"
ln -s /nonexistent "$DOTFILES/home/.dangling"
echo z > "$DOTFILES/home/.zzz"
dotgit add home/.dangling home/.zzz
link "after plain rm"
[ -f "$HOME/.apm/apm.yml" ] || fail "copy removed when its source was missing"
[ -L "$HOME/.dangling" ] || fail "tracked symlink with a missing target skipped"
[ -L "$HOME/.zzz" ] || fail "files after the missing one not linked"

# A copy goes when its file is `git rm`'d, unless its content was never in the repo.
echo old > "$DOTFILES/home/.apm/old.yml"
echo old > "$DOTFILES/home/.apm/edited.yml"
dotgit add -A
dotgit commit -qm "add copies"
link "with more copies"
dotgit rm -q home/.apm/old.yml home/.apm/edited.yml
echo changed > "$HOME/.apm/edited.yml"
link "after git rm of copies"
[ ! -e "$HOME/.apm/old.yml" ] || fail "copy of a deleted file kept"
[ -f "$HOME/.apm/edited.yml" ] || fail "changed copy removed"

# A file that becomes a folder: its old link in $HOME now leads into the repo, so linking or
# copying "over" the files in it would destroy them.
echo file > "$DOTFILES/home/.thing"
dotgit add -A
dotgit commit -qm "add thing"
link "with a file"
dotgit rm -q home/.thing
mkdir "$DOTFILES/home/.thing"
echo linked > "$DOTFILES/home/.thing/a"
echo copied > "$DOTFILES/home/.thing/b"
echo ".thing/b" >> "$DOTFILES/.dotfiles-copy"
dotgit add -A
link "file became a folder"
for f in a b; do
  [ -f "$DOTFILES/home/.thing/$f" ] && [ ! -L "$DOTFILES/home/.thing/$f" ] || fail "repo file .thing/$f destroyed"
  [ -s "$HOME/.thing/$f" ] || fail ".thing/$f not in HOME"
done

# New Mac: Oh My Zsh is cloned before the plugin inside it, both without the user's URL rewrites.
rm -rf "$HOME/.oh-my-zsh"
mkdir "$t/bin"
cat > "$t/bin/git" <<EOF
#!$BASH
if [ "\$1" = clone ]; then
  echo "\$GIT_CONFIG_GLOBAL \${*: -1}" >> "$t/clones"
  mkdir -p "\${*: -1}"
else
  exec "$(command -v git)" "\$@"
fi
EOF
chmod +x "$t/bin/git"
PATH=$t/bin:$PATH GIT_CONFIG_GLOBAL=$t/gitconfig link "new Mac"
omz=$HOME/.oh-my-zsh
[ "$(cat "$t/clones")" = "/dev/null $omz
/dev/null $omz/custom/plugins/fzf-tab-completion" ] || fail "unexpected clones: $(cat "$t/clones")"
echo "link-dotfiles: ok"
