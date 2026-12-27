# Everything that identifies the machine and its owner. Forking? Edit this file first.
{
  # macOS short user name (`whoami`).
  username = "jhill";

  # Must match `scutil --get LocalHostName`; `darwin-rebuild` / `nh` pick the config by it.
  hostname = "Joachim-MacBook-Pro";

  # What a switch does with Homebrew packages that configuration.nix doesn't list: "none" keeps
  # them, "uninstall" removes them, "zap" also deletes their data. Forking? Start with "none".
  homebrewCleanup = "uninstall";

  # GitHub repo holding your dotfiles (see README "Dotfiles"), cloned to `dir` under $HOME.
  # Set `dotfiles = null;` to skip dotfile management entirely.
  dotfiles = {
    repo = "josmo/dotfiles";
    dir = "Development/workspace/src/github.com/josmo/dotfiles";
  };
}
