# 1Password service account on a remote server

Use a 1Password service account so a headless, VM, or [background-service](./background-service.md) Supaterm server can read secrets through `op` without desktop approval prompts. See [Secrets](./secrets.md) for the basics, or [1Password Connect](./secrets-1password-connect.md) for a self-hosted Connect server.

## Set it up

1. In 1Password (**Developer → Service Accounts**), create a service account with read access only to the vaults Supaterm needs. Access is fixed at creation, and a service account cannot reach Personal, Private, or Employee vaults. Copy the token; it is shown once.
2. Install the [1Password CLI](https://developer.1password.com/docs/cli/get-started/) (`op`) on the machine that runs the Supaterm server.
3. Set `OP_SERVICE_ACCOUNT_TOKEN` in the server's environment. For a background service, add it to [`service.env`](./background-service.md#configure-the-service-environment) and run `supaterm service restart`. Do not set `OP_CONNECT_HOST` or `OP_CONNECT_TOKEN` in the same environment.
4. In **Settings → Secrets → Add provider**, enter any sign-in address such as `my.1password.com` (`op` ignores it while the token is set), then use `op://vault/item/field` references.

## Verify

On the server machine, with `OP_SERVICE_ACCOUNT_TOKEN` set in your shell to the server's token, test with a clean environment:

```bash
env -i PATH="$PATH" HOME="$(mktemp -d)" OP_SERVICE_ACCOUNT_TOKEN="$OP_SERVICE_ACCOUNT_TOKEN" \
  op read --no-newline "op://Automation/provider-token/credential" >/dev/null && echo "Secret read"
```

This checks your shell, not the server's environment. To confirm the server can read a secret, use the reference in a setting and then the feature that needs it.

## Notes

- **Agent scope**: agents run with the server's environment and can read any vault the service account can. Grant only vaults you are comfortable exposing to agents.
- **Reference names**: use the item ID when an item title contains characters other than letters, digits, spaces, `.`, `_`, and `-`.
- Supaterm gives up on a secret read after 45 seconds.
