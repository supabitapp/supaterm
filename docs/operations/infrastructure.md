# Infrastructure

The Pulumi stack in `apps/infra` manages one iroh relay per region in [relays.json](../../apps/infra/relays.json). Each relay has a Lightsail instance, a static IPv4 address, a firewall and DNS-only Cloudflare A and AAAA records. The legacy relay at `relay.supaterm.com` deploys separately.

## How it runs

**Only apply production Pulumi changes through GitHub Actions after the pull request merges into `main`.** Use `pulumi preview` locally. Never run `pulumi up` against `prod` from a local checkout.

- State lives in `s3://supaterm-pulumi-state-477013660939` (eu-north-1). The stack holds no secrets, so it uses the passphrase provider with an empty passphrase.
- `.github/workflows/infra.yml` previews on pull requests, deploys on merge to `main` through the `infra` environment, and checks for drift every morning in the `infra-drift` environment.
- Each GitHub environment has its own `CLOUDFLARE_API_TOKEN` for the `supaterm.com` zone. Grant DNS Write to `infra` and DNS Read to `infra-drift`. Pull request previews use the saved stack state without either token.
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

`converge.sh check` checks every relay against `apps/infra/box`. Set both `AWS_REGION` and `IROH_INSTANCE` to check one host. Use `apply` to reconcile the same hosts. A Pulumi refresh needs a Cloudflare DNS read token in `CLOUDFLARE_API_TOKEN`. A DNS change needs write access.

When adding a region, include the [relays.json](../../apps/infra/relays.json) change and any required deployment permissions in the infrastructure PR. If the workflow cannot provision the instance, resolve that through review before deploying. Verify TLS and an iroh connection before adding its URL to [the client defaults](../../packages/contracts/src/relay.ts). Keep `iroh.supaterm.com` working for clients that know only that address.

## The box

- The instance is a 512 MB nano. dnf runs out of memory without the 1 GB swap file that `apply.sh` creates.
- nftables limits each IPv4 address and each IPv6 /64 to 50 open connections across ports 80 and 443. The limit needs connection tracking, so only TCP 80 and 443 are tracked, in a table of 65,536 entries. A full table slows new relay connections and leaves SSH and UDP untouched.
- dnf tracks the latest Amazon Linux 2023 release (`/etc/dnf/vars/releasever`), so dnf-automatic sees new security fixes. It applies them daily and never reboots. Reboot by hand when a kernel update needs it.
- Supaterm and Deside each use a separate [public token](../internals/remote.md#relay-hosts-answer-on-two-transports). The relay accepts any token in `access.shared_token` in [config.toml](../../apps/infra/box/files/etc/iroh-relay/config.toml). To rotate Supaterm's token, add the new value and deploy before changing [`RELAY_TOKEN`](../../native/iroh/src/node.rs) in the clients. Remove only Supaterm's old value once builds using it are out of service.
- The relay keeps its Let's Encrypt certificate under `/var/lib/private/iroh-relay/certs`. Replacing the instance issues a new one, and Let's Encrypt allows five duplicates a week.
