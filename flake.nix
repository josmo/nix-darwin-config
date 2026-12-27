{
  description = "nix-darwin system flake";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    nix-darwin.url = "github:nix-darwin/nix-darwin/master";
    nix-darwin.inputs.nixpkgs.follows = "nixpkgs";
    # Not in nixpkgs (zsh-fzf-tab is a different project).
    fzf-tab-completion = {
      url = "github:lincheney/fzf-tab-completion";
      flake = false;
    };
  };

  outputs =
    {
      self,
      fzf-tab-completion,
      nix-darwin,
      nixpkgs,
    }:
    let
      user = import ./user.nix;
      system = "aarch64-darwin"; # Apple silicon only
      pkgs = nixpkgs.legacyPackages.${system};
    in
    {
      # $ nh darwin switch   (or: sudo darwin-rebuild switch --flake .)
      darwinConfigurations.${user.hostname} = nix-darwin.lib.darwinSystem {
        specialArgs = { inherit self user fzf-tab-completion; };
        modules = [
          ./configuration.nix
          ./apps.nix
          ./sandbox
          ./vpn
        ];
      };
      formatter.${system} = pkgs.nixfmt-tree;

      # $ nix flake check   Lints the shell scripts and workflows, and runs the tests.
      checks.${system} = {
        shellcheck = pkgs.runCommand "shellcheck" { } ''
          ${pkgs.shellcheck}/bin/shellcheck ${./link-dotfiles.sh} ${./sandbox/sandbox} ${./sandbox/tests/run.sh} ${./tests/link-dotfiles.sh} ${./vpn/ip-up}
          touch $out
        '';
        workflows = pkgs.runCommand "workflows-lint" { } ''
          ${pkgs.actionlint}/bin/actionlint ${./.github/workflows}/*.yml
          ${pkgs.zizmor}/bin/zizmor --offline ${./.github/workflows}/*.yml
          # zizmor wants a full SHA but not the version comment that says what it is.
          if grep -n "uses:" ${./.github/workflows}/*.yml | grep -vE "@[0-9a-f]{40} # v[0-9]"; then
            echo "pin actions as: owner/repo@<full SHA> # v1.2.3" >&2
            exit 1
          fi
          touch $out
        '';
        link-dotfiles = pkgs.runCommand "link-dotfiles-test" { nativeBuildInputs = [ pkgs.git ]; } ''
          bash ${./tests/link-dotfiles.sh} ${./link-dotfiles.sh}
          touch $out
        '';
        sandbox = pkgs.runCommand "sandbox-test" { nativeBuildInputs = [ pkgs.git ]; } ''
          bash ${./sandbox}/tests/run.sh
          touch $out
        '';
        calendar = pkgs.runCommand "calendar-test" { nativeBuildInputs = [ pkgs.nodejs ]; } ''
          node ${./tools/googlescripts/syncBusyBlocks.test.js} ${./tools/googlescripts/syncBusyBlocks.gs}
          touch $out
        '';
      };
    };
}
