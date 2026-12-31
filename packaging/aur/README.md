# AUR packaging

This directory maintains the [`supaterm-bin`](https://aur.archlinux.org/packages/supaterm-bin) and
[`supaterm-nightly-bin`](https://aur.archlinux.org/packages/supaterm-nightly-bin) packages. Both
repackage the official x86_64 and ARM64 AppImages from GitHub Releases.

## Local builds

Release workflows skip AUR. To validate a release locally on Arch Linux:

```bash
sudo pacman -Syu --needed base-devel github-cli jq namcap
GH_TOKEN=$(gh auth token) RELEASE_TAG=v0.1.7 \
  packaging/aur/scripts/release.sh
```
