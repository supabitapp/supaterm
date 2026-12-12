# Infrastructure

`apps/infra` is a Pulumi program that owns the iroh relay at `iroh.supaterm.com`: its Lightsail instance, static IP and firewall, and everything on the box under `apps/infra/box`. Everything else we host still deploys from its own workflow.

## How it runs

- State lives in `s3://supaterm-pulumi-state-477013660939` (eu-north-1). The stack holds no secrets, so it uses the passphrase provider with an empty passphrase.
- `.github/workflows/infra.yml` previews on pull requests, deploys on merge to `main` through the `infra` environment, and checks for drift every morning in the `infra-drift` environment.
- GitHub assumes AWS roles through OIDC. Pull request previews get `supaterm-infra-github-preview`, which can read state and Lightsail but cannot write state, change Lightsail or SSH into the box. Only the `infra` and `infra-drift` environments can assume `supaterm-infra-github`, and both must stay limited to `main` in the repository's environment settings. That role cannot create or delete instances. `apps/infra/scripts/bootstrap.sh` creates the bucket, the OIDC provider and both roles, and is safe to rerun.
- Box changes go through `apps/infra/box/apply.sh`. Pulumi reruns it whenever a git-tracked file under `apps/infra/box` changes, and only tracked files reach the box. It fetches a short-lived Lightsail SSH certificate, so no key is stored anywhere. It restarts the relay only when the binary, unit or config is newer than the running process, and fails the deploy if the relay stops answering on its metrics port.

## Working locally

`apps/infra` sits outside the root workspace with its own lockfile, so its Pulumi dependencies stay out of everyone else's install. From `apps/infra`, with AWS credentials for the account:

```sh
pnpm install
export PULUMI_CONFIG_PASSPHRASE=""
mise x pulumi@3.280.0 -- pulumi preview --stack prod
./scripts/converge.sh check
```

`converge.sh check` reports anything on the box that differs from `apps/infra/box` and changes nothing. `converge.sh apply` fixes it. Edit the box by hand only in an emergency, then bring the repo in line, because the next deploy or drift check will undo or report it.

## The box

- The instance is a 512 MB nano. dnf runs out of memory without the 1 GB swap file that `apply.sh` creates.
- nftables limits each IPv4 address and each IPv6 /64 to 50 open connections across ports 80 and 443. The limit needs connection tracking, so only TCP 80 and 443 are tracked, in a table of 65,536 entries. A full table slows new relay connections and leaves SSH and UDP untouched.
- dnf tracks the latest Amazon Linux 2023 release (`/etc/dnf/vars/releasever`), so dnf-automatic sees new security fixes. It applies them daily and never reboots. Reboot by hand when a kernel update needs it.
- The relay admits any iroh client. To limit it to Supaterm, set `access.shared_token` in `apps/infra/box/files/etc/iroh-relay/config.toml` to a list holding `RELAY_TOKEN` from [`native/iroh/src/node.rs`](../../native/iroh/src/node.rs). Read [the relay token](../internals/remote.md#relay-hosts-answer-on-two-transports) first, because a build without the token loses the relay the moment it is set. To change the token, list the old and the new one until the old builds are gone.
- The relay keeps its Let's Encrypt certificate under `/var/lib/private/iroh-relay/certs`. Replacing the instance issues a new one, and Let's Encrypt allows five duplicates a week.
