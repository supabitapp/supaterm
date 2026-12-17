# Infrastructure

The Pulumi stack in `apps/infra` manages one iroh relay per region in [relays.json](../../apps/infra/relays.json). Each relay has a Lightsail instance, a static IPv4 address, a firewall and DNS-only Cloudflare A and AAAA records. The legacy relay at `relay.supaterm.com` deploys separately.

## How it runs

**Only apply production Pulumi changes through GitHub Actions after the pull request merges into `main`.** Use `pulumi preview` locally. Never run `pulumi up` against `prod` from a local checkout.

- State lives in `s3://supaterm-pulumi-state-477013660939` (eu-north-1). The stack holds no secrets, so it uses the passphrase provider with an empty passphrase.
- `.github/workflows/infra.yml` previews on pull requests, deploys on merge to `main` through the `infra` environment, and checks for drift every morning in the `infra-drift` environment.
- Each GitHub environment has its own `CLOUDFLARE_API_TOKEN` for the `supaterm.com` zone. Grant DNS Write to `infra` and DNS Read to `infra-drift`. Pull request previews use the saved stack state without either token.
- GitHub assumes AWS roles through OIDC. Pull request previews get `supaterm-infra-github-preview`, which can read state and Lightsail but cannot write state, change Lightsail or SSH into the box. Only the `infra` and `infra-drift` environments can assume `supaterm-infra-github`, and both must stay limited to `main` in the repository's environment settings. That role cannot create or delete instances. `apps/infra/scripts/bootstrap.sh` creates the bucket, the OIDC provider and both roles, and is safe to rerun.
- Box changes roll out one region at a time in the order listed in `relays.json`. Each host must pass its health check before the next update starts. Pulumi reruns `apps/infra/box/apply.sh` whenever a git-tracked file under `apps/infra/box` changes, and only tracked files reach the box. It fetches a short-lived Lightsail SSH certificate, so deploys hold no long-lived SSH key. It restarts the relay only when the binary, unit or config is newer than the running process, and fails the deploy if the relay stops answering on its metrics port.

## Working locally

`apps/infra` sits outside the root workspace with its own lockfile, so its Pulumi dependencies stay out of everyone else's install. Install `jq` and the AWS CLI, then run these commands from `apps/infra` with AWS credentials for the account.

```sh
pnpm install
export PULUMI_CONFIG_PASSPHRASE=""
mise x pulumi@3.280.0 -- pulumi preview --stack prod
./scripts/converge.sh check
```

`converge.sh check` checks every relay against `apps/infra/box`. It reports drift without changing the managed files. To check one host, run `./scripts/converge.sh check iroh-us.supaterm.com`. The next rollout overwrites manual edits. A Pulumi refresh needs a Cloudflare DNS read token in `CLOUDFLARE_API_TOKEN`. A DNS change needs write access.

## Adding or retiring a region

The workflow does not run `scripts/bootstrap.sh`. An operator with IAM permissions must run it from `apps/infra` on merged `main` to update the GitHub roles. The deploy role can request SSH certificates for every Lightsail instance in the allowed regions. Check what else runs there before expanding access.

To add a region, first merge a permissions PR that temporarily includes the new region in `bootstrap.sh` alongside the regions from `relays.json` and grants the deploy role `lightsail:CreateInstances` and `lightsail:AllocateStaticIp` in that region. Run `./scripts/bootstrap.sh` before merging the PR that adds the relay to `relays.json`. After the deploy, remove the temporary grants and region override through review and rerun the script. Verify TLS and an iroh connection before adding the URL to [the client defaults](../../packages/contracts/src/relay.ts). Keep `iroh.supaterm.com` working for older clients.

To retire a region, remove its URL from the client defaults and allow time for older clients to migrate. Merge a PR that removes Pulumi protection for that relay and adds the required deletion permissions to `bootstrap.sh`. Run the script before merging the PR that removes the relay from `relays.json`. After the removal deploy succeeds, remove the temporary permissions through review and rerun the script to drop the region from both roles.

## The box

- Retain the public ports resource on replacement because deleting it closes every listed port, including SSH.
- The instance is a 512 MB nano. dnf runs out of memory without the 1 GB swap file that `apply.sh` creates.
- nftables limits each IPv4 address and each IPv6 /64 to 50 open connections across ports 80 and 443. The limit needs connection tracking, so only TCP 80 and 443 are tracked, in a table of 65,536 entries. A full table slows new relay connections and leaves SSH and UDP untouched.
- dnf tracks the latest Amazon Linux 2023 release (`/etc/dnf/vars/releasever`), so dnf-automatic sees new security fixes. It applies them daily and never reboots. Reboot by hand when a kernel update needs it.
- Supaterm and Deside each use a separate [public token](../internals/remote.md#relay-hosts-answer-on-two-transports). The relay accepts any token in `access.shared_token` in [config.toml](../../apps/infra/box/files/etc/iroh-relay/config.toml). To rotate Supaterm's token, add the new value and deploy before changing [`RELAY_TOKEN`](../../native/iroh/src/node.rs) in the clients. Remove only Supaterm's old value once builds using it are out of service.
- `relay-stats` is an account with no privileges. Each key in its [authorized_keys](../../apps/infra/box/files/var/lib/relay-stats/.ssh/authorized_keys) can only run [the stats script](../../apps/infra/box/files/usr/local/libexec/relay-stats), so `ssh relay-stats@iroh.supaterm.com` prints that relay's metrics and box stats. Keep the `restrict,command=` prefix on every line. Without `command=` a key gets a shell, and without `restrict` it can forward ports.
- The relay keeps its Let's Encrypt certificate under `/var/lib/private/iroh-relay/certs`. Replacing the instance issues a new one, and Let's Encrypt allows five duplicates a week.
