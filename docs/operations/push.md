# Mobile push gateway

The push Worker forwards opaque payloads directly to APNs and FCM. Staging and production use separate app identifiers, secrets, rate limits and Durable Objects. Deploying it alone does not enable notifications in the app. The environment must encrypt each alert for the paired phone before sending it. The phone must authenticate and decrypt it before displaying rich text. Never send titles, paths, questions, or decryption keys to the gateway. It cannot verify that an opaque string really is encrypted.

The gateway sees the device token, installation, sender authorization, IP address, event ID, timing, and payload size. A Durable Object per installation stores the token, hashed credentials, short-lived deduplication records and the latest encrypted iOS update per sender. It keeps that update for ten minutes, or for 24 hours while the host reports that something waits on the user. Apple and Google see routing information and the opaque envelope. Apple also receives a fixed fallback alert. Keep payloads, authorization headers and provider request URLs out of logs.

## Deploy a gateway

`push-deploy.yml` deploys staging and then production from `main` whenever a push touches `apps/web/cloudflare/push/`. Run it by hand from `main` to redeploy. Re-running an older run republishes that run's commit. A gateway change goes live on merge and has to keep serving builds that already shipped. Confirm its deploy run succeeded before releasing a host or app build that depends on it.

| Target     | Wrangler environment | Worker                  | iOS bundle ID and Android package |
| ---------- | -------------------- | ----------------------- | --------------------------------- |
| Staging    | `--env ""`           | `supaterm-push-staging` | `com.supaterm.mobile.preview`     |
| Production | `--env production`   | `supaterm-push`         | `com.supaterm.mobile`             |

To deploy outside CI, use an authenticated Wrangler session with access to the Supaterm account from the repository root. Select the target explicitly for both deploys and secret changes. For staging, run

```sh
config=apps/web/cloudflare/push/wrangler.json
vp dlx wrangler@4.147.0 deploy --config "$config" --env ""
curl -i https://push-staging.supaterm.com/health
curl -i https://supaterm-push-staging.pino.workers.dev/health
```

For production, run

```sh
config=apps/web/cloudflare/push/wrangler.json
vp dlx wrangler@4.147.0 deploy --config "$config" --env production
curl -i https://push.supaterm.com/health
curl -i https://supaterm-push.pino.workers.dev/health
```

Both URLs should return 204. This confirms liveness only. Keep `workers_dev` enabled while supported app or server builds use the original Worker URLs. Both hostnames for each environment reach the same Worker and share registrations.

Enrollment returns 503 for each platform until its credentials are configured. Run `vp dlx wrangler@4.147.0 secret put NAME --config "$config"` with the target’s `--env` argument above and the following secret names. Supply values through stdin. Keep each app ID, signing profile and provider project aligned.

- For iOS, set `APNS_TEAM_ID`, `APNS_KEY_ID` and `APNS_KEY` (the entire PKCS#8 PEM for a key restricted to the selected topic). Both distribution profiles use the production APNs endpoint. For development-signed builds use a separate Worker and sandbox APNs.
- For Android, set `FCM_SERVICE_ACCOUNT` to the service account JSON with only the permission to send to the matching Firebase project. Enable the FCM HTTP v1 API.

Before enabling clients, confirm enrollment and delivery with a signed build of the selected app on each configured platform. Check the generic iOS fallback and background decryption, then revoke the sender and verify that new sends return 403. Removing a platform's credentials disables its sends. Replacing credentials selects a fresh provider token cache.

## Exercise the gateway

Use JSON POST requests under `/v1/` with a content length of at most 4096 bytes and an `Authorization: Bearer …` header. Each client IP address, or IPv6 /64, may make about 120 requests and 8 registrations per minute at each Cloudflare location. Generate independent random 32-byte secrets and event IDs encoded as unpadded base64url. Only the phone holds the management secret.

1. Call `register` with `platform` (`ios` or `android`) and the native `token`. A 202 returns an `installation`. Obtain the challenge from the delivered push and call `confirm` with `installation` and `challenge` within five minutes using the same management secret. The iOS enrollment push is silent and requires the remote notifications background mode. If the challenge is lost, retry registration once with the same management secret after one minute. The original five-minute deadline still applies. Confirming a new challenge replaces earlier grants. Repeating the same confirmation is safe. Re-registering as the active owner returns 200 and renews the 90-day registration.
2. For each paired environment generate a separate sender secret. Call `grant` with `installation` and `grant`, the unpadded base64url SHA-256 digest of the UTF-8 string `send:` followed by the encoded sender secret. Transfer the installation and sender secret to that environment over the authenticated pairing channel. Keep encryption keys independent of these credentials. Calling `grant` again with `alerts: false` mutes that sender's ordinary alerts: `send` then returns 204 without contacting a provider, and live updates continue. Granting without the field unmutes it.
3. Call `send` with the sender bearer and `installation`, `eventId`, `ciphertext` (40–3500 base64url characters) and `expiresAt` (Unix seconds, up to five minutes ahead). The gateway tolerates up to 30 seconds of positive clock skew and caps delivery at five minutes. A 204 indicates provider acceptance or a duplicate. Delivery is best effort. The gateway allows 20 attempts per sender and 30 per installation per minute; urgent live updates and dismissals count only against their sender. A 429 carries `Retry-After`. Retry 409 (in flight), 429 or 503 with backoff using the same event ID and deadline. A 503 also follows a provider credential the gateway just discarded as rejected. A 410 retires the registration, including when APNs reports `BadDeviceToken`, `DeviceTokenNotForTopic` or `Unregistered`. A 502 means the provider rejected gateway credentials or permissions. Check the sender configuration before retrying. The phone must also deduplicate events and reject expired or unauthenticated content.
4. Use the management bearer to `revoke` a grant with the same fields as `grant`, or `remove` the installation with `installation` alone. Remove the old installation when the device token rotates and enroll the replacement.

## Verify ongoing activity

Deploy the Worker before updating the hosts and the native app. The iOS app and Live Activity extension need matching App Group entitlements and provisioning profiles. An over-the-air JavaScript update cannot add the entitlement.

The phone uses its owner credential to bind a channel to each sender grant. On iOS, `/v1/activity-group` binds the same channel and ActivityKit update token across environments. Each host compresses its snapshot, pads it to 464 bytes and encrypts it. With the key ID, nonce and authentication tag, each envelope takes 508 bytes, or 678 base64url characters. The Worker sends five snapshots together to stay within the 4 KB APNs limit, first those whose host marked `attention: true` and then the most recently renewed. A plus sign marks a partial count. Each host and phone derive a separate activity key for that channel. The phone passes `arm: true` when the user sends a message, which keeps the card for two minutes even if a host ends it first. The Worker's alarm drops a host that stops renewing and dismisses the card once none remain. A new ActivityKit token on the same channel immediately receives the stored snapshots. Android uses `/v1/activity` with the device token, receives every update at FCM high priority without a collapse key, and combines updates on the phone. Replace the binding after token rotation and pass a null channel to clear it. Only the matching sender can post an encrypted envelope with that channel and an `update` or `end` phase to `/v1/live`. A 410 on this endpoint retires that activity on the host. Ordinary alerts remain independent.

The host includes `urgent: true` on a `/v1/live` update when a thread newly needs attention or has a fresh result that qualifies for an alert, and `attention: true` while any thread waits on the user. The Worker sends urgent updates and final card dismissals at APNs priority 10. Other updates use priority 5, including when one environment ends and others remain active. The flags reveal urgency and that something waits, but leave the reason encrypted.

With the app open, start work and wait for the card before locking the phone. Start a second environment and check that both appear on one card. Verify that ending one leaves the other visible and that ending the last clears the card while locked. On iOS, check that the Apple key allows the bundle’s `.push-type.liveactivity` topic and that the app and widget share the same App Group. The widget reads a key for each activity from that group while the phone is locked. On Android, check that the notification expires if updates stop. No alert text, project, thread, model, or count belongs in the unencrypted activity payload.
