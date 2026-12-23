# Dev container

`.devcontainer/` provides a Linux development environment matching CI, with Mise-managed Node and pnpm, Rust, and the GitHub CLI installed and workspace dependencies prepared before you attach. `node_modules/.bin` and Mise's shims are on `PATH`, so bare `vp`, `node` and `pnpm` work in container terminals. Open the repo in VS Code ("Reopen in Container") or create a GitHub Codespace.

## What works

- `vp run dev` (open the printed pairing URL through the forwarded web port; in browser Codespaces, pass the forwarded origin via `SUPATERM_DEV_ALLOWED_ORIGINS` if rejected).
- Linux CI checks: focused `vp test run <files>`, `vp run check <paths>`, `vp run build:desktop`, and the resource-monitor Cargo build and tests.

## State and caching

`SUPATERM_HOME` points at the workspace's gitignored `.supaterm`. Named Docker volumes hold the pnpm store and root `node_modules` so container rebuilds stay fast and off slow host bind mounts. The host sees an empty `node_modules`; run tooling inside the container.

## Out of scope

- Windowed Electron development and mobile native builds (Xcode / Android SDK) are host-only; headless desktop bundles and static checks run in the container.
- `vp run dev --share` requires Tailscale, which is not provisioned here.

## Prebuilds

Codespaces prebuilds bake in `onCreateCommand` and `updateContentCommand` automatically. Note that prebuild snapshots exclude named caching volumes, so a prebuild-first workflow may prefer dropping the volume mounts. Outside Codespaces, push a prebuilt image with:

```bash
devcontainer build --workspace-folder . --push true --image-name <registry>/supaterm-devcontainer:latest
```
