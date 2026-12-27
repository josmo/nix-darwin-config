# nix-darwin-config

A [nix-darwin](https://github.com/nix-darwin/nix-darwin) flake for a whole Apple silicon Mac: CLI tools
from nixpkgs, apps from Homebrew and the App Store, dotfiles linked from a separate repo,
and a sandbox for coding agents.

## Layout

| Path | What it is |
|------|------------|
| `user.nix` | **Who and what machine.** User name, hostname, Homebrew cleanup, dotfiles repo. Edit this first when forking. |
| `flake.nix` | Inputs (nixpkgs, nix-darwin) and outputs: the system config, `nix fmt`, and `nix flake check` (linters and the tests). |
| `.github/workflows/`, `renovate.json5` | CI: `nix flake check` on every PR and push to `main`. Update PRs from [Renovate](https://docs.renovatebot.com). |
| `apps.nix` | What gets installed: nix packages, Homebrew taps/brews/casks, App Store apps. Trim this when forking. |
| `configuration.nix` | The system: zsh, direnv, Homebrew settings, dotfiles linking, Touch ID sudo. |
| `link-dotfiles.sh` | Run on every switch. Clones the dotfiles repo if missing, then links its dotfiles into `$HOME`. |
| `sandbox/` | `sandbox` command: run Claude/OpenCode/Antigravity in a microVM with [smolbento](https://github.com/pelotech/smolbento). Optional. Take just the sandbox, the sandbox with this repo, or both with your dotfiles: see [sandbox/README.md](sandbox/README.md#install). |
| `vpn/` | Split tunnel for macOS L2TP/PPP VPNs: on connect, routes the hosts listed in `~/.config/vpn-routes/<VPN name>` (one per line, kept out of git) through the VPN. Turn off "Send all traffic over VPN connection" for that VPN. |
| `tools/` | Odds and ends not wired into the system (e.g. a Google Apps Script). |

## Dotfiles

Dotfiles live in their own repo (set in `user.nix`), not here. On every switch,
`link-dotfiles.sh`:

1. Clones the repo over HTTPS to `~/<dotfiles.dir>` if it isn't there, then sets the push URL to SSH.
2. Symlinks every **git-tracked** path under the repo's `home/` to the same path under `$HOME`
   (e.g. `home/.config/nvim/init.vim` → `~/.config/nvim/init.vim`). Untracked files and
   everything outside `home/` (README, CI config) are never linked.
   A different real file already there is kept as `<name>.before-dotfiles-<timestamp>`.
3. Copies instead of linking any `home/` path matching a glob in the repo's `.dotfiles-copy`
   (for tools that reject symlinks). The repo wins: copies are overwritten each switch.
4. Removes symlinks whose target was `git rm`'d, and copies too if their content is unchanged.

Then, if the dotfiles ship `.apm/apm.yml`, activation runs `apm install --global`, so APM
changes deploy on switch and APM-written config the copies overwrote (e.g. opencode's `mcp`)
comes back. Offline, it prints a warning and the switch continues.

The checkout path is exported as `$DOTFILES`. To start your own dotfiles repo, create one
with your dotfiles under `home/` at the paths they'd have under `$HOME` (`home/.zshrc`,
`home/.gitconfig`, `home/.config/...`). Never commit credentials (`.npmrc`, `.aws/`, `.kube/`, gh tokens).
Don't want any of this? Set `dotfiles = null;` in `user.nix`.

## Fork it

1. **Install Nix.** [Determinate Nix](https://docs.determinate.systems/) is assumed:
   `nix.enable = false` here because Determinate manages the Nix daemon. With upstream Nix,
   remove that line. Use the
   [macOS package](https://install.determinate.systems/determinate-pkg/stable/Universal), or:
   ```sh
   curl --proto '=https' --tlsv1.2 -sSf -L https://install.determinate.systems/nix | sh -s -- install
   ```
   Then open a new terminal.
2. **Install [Homebrew](https://brew.sh).** nix-darwin drives it but doesn't install it.
3. **Fork and clone** to `/etc/nix-darwin` (the path `nh` is configured with):
   ```sh
   sudo git clone https://github.com/<you>/nix-darwin-config /etc/nix-darwin
   sudo chown -R "$(whoami)" /private/etc/nix-darwin
   ```
4. **Edit `user.nix`:** `username` (`whoami`) and `hostname` (`scutil --get LocalHostName`).
   For the first switch, also set:
   - `dotfiles = null;`, or you get my dotfiles, with my git name, email and signing key.
   - `homebrewCleanup = "none";`, because `"uninstall"` removes every Homebrew package you have
     that `apps.nix` doesn't list.
5. **Trim `apps.nix`** to a few packages and casks you know you want; add more once it works.
   Sign in to the App Store first or remove `masApps`.
6. **Drop the sandbox** if you don't want it: remove `./sandbox` from `modules` in `flake.nix`.
7. **First switch** (nh isn't installed yet):
   ```sh
   cd /etc/nix-darwin
   sudo nix run nix-darwin -- switch --flake .
   ```
   Then open a new terminal.
8. **Add your dotfiles** (optional): make your own repo (see [Dotfiles](#dotfiles)), or fork
   [mine](https://github.com/josmo/dotfiles) and follow its "Make it yours" section. Then set
   `dotfiles` in `user.nix` to that repo and run `nh darwin switch`.
9. **Turn on automation** (optional): GitHub turns off workflows in forks until you enable them in
   the fork's Actions tab. For update PRs, install the
   [Renovate app](https://github.com/apps/renovate) on the fork. Neither needs secrets.

## Updates

Renovate waits until a release is 7 days old before it opens a PR. `flake.lock` is the exception:
it follows branches, which have no release date, so its weekly PR opens right away. Leave that one
open for 7 days before you merge it. Nothing merges by itself.

## Day to day

```sh
nh darwin switch            # apply changes (from any directory)
nh darwin switch --update   # also update flake.lock
brew upgrade && mas upgrade # upgrade Homebrew and App Store apps (a switch only installs missing ones)
nix flake check             # eval the config, lint the scripts and workflows, run the tests
nix fmt                     # format .nix files
nh clean all --keep-since 7d   # free disk space now (also runs weekly)
```

Commits use [Conventional Commits](https://www.conventionalcommits.org).
