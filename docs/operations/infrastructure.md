# Infrastructure

`apps/infra` is a Pulumi program that owns the iroh relay at `iroh.supaterm.com`: its Lightsail instance, static IP and firewall, and everything on the box under `apps/infra/box`. Everything else we host still deploys from its own workflow.

## How it runs

- State lives in `s3://supaterm-pulumi-state-477013660939` (eu-north-1). The stack holds no secrets, so it uses the passphrase provider with an empty passphrase.
- `.github/workflows/infra.yml` previews on pull requests, deploys on merge to `main` after a reviewer approves the `infra` environment, and checks for drift every morning.
- GitHub assumes the `supaterm-infra-github` role through OIDC. `apps/infra/scripts/bootstrap.sh` creates the bucket, the OIDC provider and the role, and is safe to rerun. The role cannot create or delete instances.
- Box changes go through `apps/infra/box/apply.sh`. Pulumi reruns it whenever a file under `apps/infra/box` changes. It fetches a short-lived Lightsail SSH certificate, so no key is stored anywhere. It restarts the relay only when the binary, unit or config changed.

## Working locally

From `apps/infra`, with AWS credentials for the account:

```sh
export PULUMI_CONFIG_PASSPHRASE=""
mise x pulumi@3.280.0 -- pulumi preview --stack prod
./scripts/converge.sh check
```

`converge.sh check` reports anything on the box that differs from `apps/infra/box` and changes nothing. `converge.sh apply` fixes it. Edit the box by hand only in an emergency, then bring the repo in line, because the next deploy or drift check will undo or report it.

## The box

- The instance is a 512 MB nano. dnf runs out of memory without the 1 GB swap file that `apply.sh` creates.
- nftables limits each IPv4 address and each IPv6 /64 to 50 open connections across ports 80 and 443.
- dnf-automatic applies security updates daily and never reboots. Reboot by hand when a kernel update needs it.
- The relay keeps its Let's Encrypt certificate under `/var/lib/private/iroh-relay/certs`. Replacing the instance issues a new one, and Let's Encrypt allows five duplicates a week.
