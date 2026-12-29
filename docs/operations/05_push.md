# Mobile push gateway

The push Worker in `apps/web/cloudflare/push/` forwards opaque payloads directly to APNs and FCM. Staging and production use separate app identifiers, secrets, rate limits and Durable Objects. Deploying it alone does not enable notifications in the app. The environment must encrypt each alert for the paired phone before sending it, and the phone must authenticate and decrypt it before displaying rich text. Never send titles, paths, questions, or decryption keys to the gateway. It cannot verify that an opaque string really is encrypted.

The gateway sees the device token, installation, sender authorization, IP address, event ID, timing, and payload size. A Durable Object per installation stores the token, hashed credentials, short-lived deduplication records and the latest encrypted iOS update per sender. Apple and Google see routing information and the opaque envelope. Apple also receives a fixed fallback alert. Keep payloads, authorization headers and provider request URLs out of logs.

## Deploy a gateway

`push-deploy.yml` deploys staging and then production from `main` whenever a push touches `apps/web/cloudflare/push/`. Dispatch it from `main` to redeploy. Re-running an older run republishes that run's commit. A gateway change goes live on merge and has to keep serving builds that already shipped. Confirm its deploy run succeeded before releasing a host or app build that depends on it.

| Target     | Wrangler environment | Worker                  | iOS bundle ID and Android package |
| ---------- | -------------------- | ----------------------- | --------------------------------- |
| Staging    | `--env ""`           | `supaterm-push-staging` | `com.supaterm.mobile.preview`     |
| Production | `--env production`   | `supaterm-push`         | `com.supaterm.mobile`             |

To deploy outside CI, use an authenticated Wrangler session with access to the Supaterm account from the repository root. Select the target explicitly for both deploys and secret changes. For production, run

```sh
config=apps/web/cloudflare/push/wrangler.json
vp dlx wrangler@4.147.0 deploy --config "$config" --env production
curl -i https://push.supaterm.com/health
curl -i https://supaterm-push.pino.workers.dev/health
```

For staging, pass `--env ""` and check `push-staging.supaterm.com` and `supaterm-push-staging.pino.workers.dev`. Both URLs should return 204, which confirms liveness only. Both hostnames reach the same Worker and share registrations. Keep `workers_dev` enabled while supported app or server builds use the original Worker URLs.

## Credentials

Enrollment returns 503 for each platform until its credentials are configured. Run `vp dlx wrangler@4.147.0 secret put NAME --config "$config"` with the target's `--env` argument and supply each value through stdin. Keep each app ID, signing profile and provider project aligned.

- For iOS, set `APNS_TEAM_ID`, `APNS_KEY_ID` and `APNS_KEY` (the entire PKCS#8 PEM for a key restricted to the selected topic). Both distribution profiles use the production APNs endpoint. Development-signed builds need a separate Worker on sandbox APNs.
- To move the production app to another Apple team, set `APNS_HANDOVER=1` before the transfer. Apple's answer to the wrong team's key is not a verdict on the phone, so the Worker then retries rejected tokens instead of retiring phones. Create a key on the new team in advance. It must be team scoped, because a key can be restricted only to topics its team owns. Test it from outside the Worker: Apple answers `TopicDisallowed` until the transfer completes. Alerts sent before the switch are lost, so switch at once. Use `secret bulk` to replace `APNS_TEAM_ID`, `APNS_KEY_ID` and `APNS_KEY` and set `APNS_PORT=2197` in one call. To go back, restore the old values and set `APNS_PORT` to `null` in one call. Confirm delivery, then delete `APNS_HANDOVER`.
- Once moved, keep `APNS_PORT=2197` on production and leave it unset on staging. Cloudflare reuses connections per port, and APNs answers 403 when unrelated keys share one.
- For Android, set `FCM_SERVICE_ACCOUNT` to a service account JSON that can only send to the matching Firebase project, and enable the FCM HTTP v1 API.

Removing a platform's credentials disables its sends. Before enabling clients, confirm enrollment and delivery with a signed build of the selected app on each configured platform. Check the generic iOS fallback and background decryption, then revoke the sender and verify that new sends return 403.

## Trust model

- Only the phone holds the management secret. It registers the native token, confirms the challenge from the enrollment push, and grants, mutes, or revokes senders.
- Each paired environment gets its own sender secret. The phone grants it by digest and hands it to that environment over the authenticated pairing channel. Encryption keys stay independent of both credentials.
- Senders retry 409, 429 and 503 with the same event ID and deadline. A 410 retires the registration or live activity on the host. A 502 means the provider rejected the gateway's credentials, so check the gateway configuration before retrying. The phone still deduplicates events and rejects expired or unauthenticated content.

## Clearing read alerts

The host decides what was read and names the alerts to remove by event ID inside an encrypted `/v1/clear` message, because only the host knows every thread behind a combined alert. The gateway sends it as a background push and learns only that something was cleared. It must never travel over `/v1/send`, which always shows an alert on iOS.

Apple drops background pushes sent more than a few times an hour and keeps only the newest one for an offline phone. The host therefore spaces them out and repeats the recent list in each. The phone also asks for that list when it connects, which covers a force-quit app.

To verify on a signed build, lock the phone, let two threads finish at once, and read them one at a time on another device. The combined alert must stay after the first and go after the second.

## Verify ongoing activity

Deploy the Worker before updating the hosts and the native app. The iOS app and Live Activity extension need matching App Group entitlements and provisioning profiles. An over-the-air JavaScript update cannot add the entitlement. The Apple key must allow the bundle's `.push-type.liveactivity` topic.

On iOS one ActivityKit card shows every paired environment. Each host pads its encrypted snapshot to a fixed size so that several fit in one APNs payload, and the phone and each host derive a separate key for that card. Android receives each host's update and combines them on the phone. The `urgent` and `attention` flags reveal urgency and that something waits on the user, but leave the reason encrypted. No alert text, project, thread, model, or count belongs in the unencrypted activity payload.

With the app open, start work and wait for the card before locking the phone. Start a second environment and check that both appear on one card. Verify that ending one leaves the other visible and that ending the last clears the card while locked. On Android, check that the notification expires if updates stop.
