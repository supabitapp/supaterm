# 1Password Connect on a remote server

Read secrets through a self-hosted 1Password Connect server on a headless or [remote](./remote-access.md) Supaterm host, with no desktop approval prompts. If you don't already run Connect, a [1Password service account](./secrets-1password-service-account.md) is simpler. See [Secrets](./secrets.md) for the basics.

## Set it up

1. In 1Password, create a Connect server and an access token limited to the vaults Supaterm needs.
2. Deploy the Connect API and sync containers where the Supaterm server can reach them.
3. Install the [1Password CLI](https://developer.1password.com/docs/cli/get-started/) (`op`) on the machine that runs the Supaterm server.
4. Set `OP_CONNECT_HOST` and `OP_CONNECT_TOKEN` in the server's environment. Use an `https://` address unless Connect runs on the same machine or a private network you trust. For a background service, add both to [`service.env`](./background-service.md#configure-the-service-environment) and run `supaterm service restart`. Do not set `OP_SERVICE_ACCOUNT_TOKEN` in the same environment.
5. In **Settings → Secrets → Add provider**, enter any sign-in address such as `my.1password.com` (`op` ignores it while Connect is configured), then use `op://vault/item/field` references.

## Verify

On the server machine, with `OP_CONNECT_HOST` and `OP_CONNECT_TOKEN` set in your shell to the server's values, test with a clean environment:

```bash
curl -s "$OP_CONNECT_HOST/health"
env -i PATH="$PATH" HOME="$(mktemp -d)" OP_CONNECT_HOST="$OP_CONNECT_HOST" OP_CONNECT_TOKEN="$OP_CONNECT_TOKEN" \
  op read --no-newline "op://Automation/provider-token/credential" >/dev/null && echo "Secret read"
```

The health response names the 1Password Connect API; anything else means the address points somewhere else, such as a reverse proxy. This checks your shell, not the server's environment. To confirm the server can read a secret, use the reference in a setting and then the feature that needs it.

## Notes

- **Agent scope**: agents run with the server's environment and can read any vault the Connect token can. Grant only vaults you are comfortable exposing to agents.
- **Reference names**: use the item ID when an item title contains characters other than letters, digits, spaces, `.`, `_`, and `-`, such as a colon.
- Over Connect, `op` can read items but cannot list vaults or accounts, so test with `op read`, not `op vault list`. Supaterm gives up on a secret read after 45 seconds.
