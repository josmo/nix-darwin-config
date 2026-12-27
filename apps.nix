# What gets installed. Forking? Trim these lists to what you use.
{ pkgs, ... }:
{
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

  homebrew = {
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
}
