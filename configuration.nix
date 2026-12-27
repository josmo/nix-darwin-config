{
  config,
  fzf-tab-completion,
  pkgs,
  self,
  user,
  ...
}:
let
  home = "/Users/${user.username}";
  # Single source of truth for the dotfiles checkout. Exported as $DOTFILES for shells
  # (see environment.variables) and used by the activation script below.
  dotfiles = if user.dotfiles == null then null else "${home}/${user.dotfiles.dir}";
  # HTTPS for the bootstrap clone: activation runs under sudo with no ssh-agent or keys.
  # Pushes are pointed at SSH right after cloning.
  dotfilesRepo = "https://github.com/${user.dotfiles.repo}.git";
  dotfilesPushUrl = "git@github.com:${user.dotfiles.repo}.git";
  # What `apm install` shells out to: git fetches packages, python3 runs apm.yml's lifecycle script.
  apmPath = pkgs.lib.makeBinPath [
    pkgs.git
    pkgs.python3
  ];
in
{
  nixpkgs.config = {
    allowUnfree = true;
  };
  system.primaryUser = user.username;
  nix.enable = false;

  # Replaces the geerlingguy.dotfiles Ansible role: symlink dotfiles from the repo into $HOME.
  # Activation runs as root, so the script is run as the primary user. See link-dotfiles.sh.
  system.activationScripts.postActivation.text = pkgs.lib.optionalString (dotfiles != null) ''
    sudo --set-home --user=${user.username} -- env DOTFILES=${dotfiles} DOTFILES_REPO=${dotfilesRepo} DOTFILES_PUSH_URL=${dotfilesPushUrl} \
      ${pkgs.bash}/bin/bash ${./link-dotfiles.sh} \
      || echo "warning: linking dotfiles failed; see the error above" >&2

    # Re-apply APM after linking: the copies overwrite APM-written config (opencode.json's mcp),
    # and apm.yml changes only deploy on install. Offline, it only warns.
    if [ -f ${home}/.apm/apm.yml ]; then
      sudo --set-home --user=${user.username} -- env PATH=${apmPath}:/usr/bin:/bin \
        ${config.homebrew.prefix}/bin/apm install --global \
        || echo "warning: apm install failed; run 'apm install --global'" >&2
    fi
  '';
  environment.systemPackages = with pkgs; [
    act
    rage
    age-plugin-yubikey
    antigravity-cli
    argocd
    autoconf
    automake
    awscli2
    brotli
    cmake
    delve
    eksctl
    fnm
    fpm
    fzf
    gawk
    getopt
    gh
    git-filter-repo
    git-lfs
    git-sizer
    gnupg
    gnutar
    go
    golangci-lint
    (google-cloud-sdk.withExtraComponents [ google-cloud-sdk.components.gke-gcloud-auth-plugin ])
    gopls
    gradle
    gron
    hcledit
    helmfile
    helm-docs
    heroku
    innoextract
    jq
    just
    k9s
    kind
    krew
    kubeconform
    kubebuilder
    kubernetes-helm
    kubevirt
    kubie
    kustomize
    kustomize-sops
    mas
    neovim
    nmap
    openconnect
    opensc
    oras
    packer
    pnpm
    prek
    poppler-utils
    protobuf
    pulumi
    (python3.withPackages (ps: [
      ps.mkdocs
      ps.mkdocs-material
    ]))
    qemu
    renovate
    rpm
    ruby
    rustup
    shellcheck
    shfmt
    sops
    sshuttle
    stern
    telepresence2
    tenv
    terraform-docs
    tflint
    tmux
    trivy
    vpn-slice
    watch
    wget
    wimlib
    yarn
    yq
    zsh-completions
  ];

  environment.variables = {
    EDITOR = "nvim";
    # .zshrc sources both.
    ZSH = "${pkgs.oh-my-zsh}/share/oh-my-zsh";
    FZF_TAB_COMPLETION = "${fzf-tab-completion}";
  }
  // pkgs.lib.optionalAttrs (dotfiles != null) { DOTFILES = dotfiles; };

  programs.direnv = {
    enable = true;
    nix-direnv.enable = true;
  };

  # `nh darwin switch [--update]` from any directory. programs.nh.clean needs nix.enable,
  # which Determinate Nix owns here, so cleanup runs from the daemon below instead.
  programs.nh = {
    enable = true;
    flake = "/private/etc/nix-darwin";
  };

  # Weekly prune of old generations/gcroots plus GC; launchd catches up after sleep.
  # Determinate's own GC is off (/etc/determinate/config.json), so this is the only collector.
  launchd.daemons.nh-clean = {
    # launchd's PATH lacks Determinate's nix, which nh shells out to.
    path = [ "/nix/var/nix/profiles/default/bin" "/usr/bin" "/bin" ];
    serviceConfig = {
      # Direct exec, not `command`: nix-darwin wraps `command` in /bin/sh, so Background Items showed "sh".
      ProgramArguments = [ "${pkgs.nh}/bin/nh" "clean" "all" "--keep-since" "7d" "--keep-one" ];
      StartCalendarInterval = [ { Weekday = 0; Hour = 3; Minute = 30; } ];
      # A missed run fires on wake, likely while in use; keep the GC's disk I/O out of the way.
      ProcessType = "Background";
      LowPriorityIO = true;
      LowPriorityBackgroundIO = true;
      StandardOutPath = "/var/log/nh-clean.log";
      StandardErrorPath = "/var/log/nh-clean.log";
    };
  };

  # launchd only appends to the log: rotate it at 1 MB, keep 2 old ones (N: no process to signal).
  environment.etc."newsyslog.d/nh-clean.conf".text = ''
    /var/log/nh-clean.log 644 2 1000 * NJ
  '';

  programs.zsh = {
    enable = true;
    enableAutosuggestions = true;
    enableSyntaxHighlighting = true;
    # Oh My Zsh and .zshrc set up completion and the prompt.
    enableGlobalCompInit = false;
    enableBashCompletion = false;
    promptInit = "";
  };

  homebrew = {
    enable = true;
    onActivation = {
      autoUpdate = true; # Fetch the newest stable branch of Homebrew's git repo
      # Not on switch: one failed app upgrade would stop it before dotfiles are linked. See README.
      upgrade = false;
      # 'uninstall': remove formulae/casks/taps not listed in the generated Brewfile ('zap' also purges their data)
      cleanup = "uninstall";
    };
    taps = [ "gromgit/fuse" "hewigovens/tap" ];
    brews = [
      "apm"
      "aws-sso-cli"
      "awsdac"
      "cfn-lint"
      "cosign"
      "gromgit/fuse/sshfs-mac"
      "hf"
      "jenv"
      "mlx-lm"
      "mole"
      "opencode"
      "virt-manager"
    ];
    casks = [
      "1password"
      "1password-cli"
      "arq"
      "azure-cli"
      "brave-browser"
      "bruno"
      "calibre"
      "claude-code@latest"
      "cyberduck"
      "docker-desktop"
      "dotnet-sdk"
      "freemind"
      "gitify"
      "gitup-app"
      "godot"
      "google-chrome"
      "hewigovens/tap/jayjay"
      "insync"
      "iterm2"
      "jetbrains-toolbox"
      "karabiner-elements"
      "kdiff3"
      "keybase"
      "macfuse"
      "mattermost"
      "meld"
      "mist"
      "multipass"
      "ngrok"
      "notunes"
      "ollama-app"
      "opencode-desktop"
      "opensc-app"
      "pop-app"
      "postman"
      "realvnc-connect-viewer"
      "rectangle"
      "slack"
      "sourcegit"
      "stats"
      "temurin@21"
      "transmission"
      "visual-studio-code"
      "vlc"
      "zoom"
    ];
    masApps = {
      "DiverLog Lite" = 540107482;
      "GarageBand" = 682658836;
      "iMovie" = 408981434;
      "Keynote" = 409183694;
      "Kindle Classic" = 405399194;
      "Numbers" = 409203825;
      "Pages" = 409201541;
      "PDFgear" = 6469021132;
      "ScreenFlow" = 1107828211;
      "Tailscale" = 1475387142;
      "Trello" = 1278508951;
      "WhatsApp" = 310633997;
      "Windows App" = 1295203466;
      "WireGuard" = 1451685025;
      "Xcode" = 497799835;
    };
  };

  # Set Git commit hash for darwin-version.
  system.configurationRevision = self.rev or self.dirtyRev or null;

  security.pam.services.sudo_local.touchIdAuth = true;

  # Used for backwards compatibility, please read the changelog before changing.
  # $ darwin-rebuild changelog
  system.stateVersion = 6;

  # The platform the configuration will be used on.
  nixpkgs.hostPlatform = user.system;
}
