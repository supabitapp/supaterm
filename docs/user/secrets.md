# Secrets

Keep credentials in 1Password instead of storing raw values in Supaterm, and let agents ask for a secret in a private card instead of the chat.

## Connect 1Password

Install and sign in to the [1Password CLI](https://developer.1password.com/docs/cli/) (`op`) on the machine that runs the Supaterm server. When you use Supaterm remotely, that is the remote machine, not the device in front of you. A desktop sign-in asks for approval on that machine, so on a headless or remote server use a [1Password service account](./secrets-1password-service-account.md) or [1Password Connect](./secrets-1password-connect.md) instead.

1. On web or desktop, open **Settings → Secrets → Add provider**. Each environment keeps its own list.
2. Enter a name and pick the 1Password account, or enter the shorthand, sign-in address, or ID that `op account list` shows.

The mobile app has no Secrets page, but it can answer an agent's secret request.

## Use secret references

Credential fields in Settings, such as provider environment variables, source control tokens, and device host tokens, show a source picker once the environment has a secret provider. Choose **Value** to save the credential itself, or choose your 1Password provider and enter a reference such as `op://vault/item/field` (copy it from 1Password with **Copy Secret Reference**).

- Select the check button next to a reference to read it now.
- Supaterm reads secrets when it needs them, for example when a provider starts, and waits up to 45 seconds. If 1Password is locked or signed out, the feature shows an error naming the secret provider. Unlock it on the server and select **Refresh** in **Settings → Providers**.
- Removing a secret provider lists and clears the fields that read from it. The secrets in 1Password are not touched.
- A Supaterm release from before secret providers treats references as unset, and saving settings there can remove them. Pick them again after you update.

## When an agent asks for a secret

An agent that needs a token or password shows a private card in the thread on web, desktop, or mobile. Type or paste the value and select **Send**, or select **Decline**. One card can ask for several values, such as an email and a password; fields that are not secret show what you type.

- With a secret provider and permission to manage providers, a single-value card also accepts a 1Password reference. Supaterm reads it once, when you answer.
- Values never appear in the conversation. A value meant for a Supaterm tool goes straight to that tool without the agent seeing it; a value for the agent's commands goes into a private file they can read for about 24 hours.
- A card waits up to an hour, then expires and the agent carries on without the value. Ask the agent to request it again when you are ready.
