# Dev container

Open the repo in the [container](../../.devcontainer/devcontainer.json) with VS Code ("Reopen in Container") or a GitHub Codespace. It has the same Mise toolchain as a local checkout, and bare `vp` works in its terminals.

Run `vp run dev` and open the printed pairing URL through the forwarded web port. If Codespaces rejects it, set `SUPATERM_DEV_ALLOWED_ORIGINS` to the forwarded origin and restart. Focused tests, `vp run check <paths>`, `vp run build:desktop` and the resource-monitor Cargo build also work.

State lives in the workspace's `.supaterm`. Named volumes hold the pnpm store and root `node_modules`, so the host and prebuild snapshots see them empty. Run tooling inside the container. A prebuild-first workflow may prefer to drop the volume mounts.

Use the host for windowed Electron, mobile native builds and `vp run dev --share`, which needs Tailscale.

To push a prebuilt image outside Codespaces:

```bash
devcontainer build --workspace-folder . --push true --image-name <registry>/supaterm-devcontainer:latest
```
