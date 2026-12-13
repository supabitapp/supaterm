# Mobile notifications

Get an alert on your phone when an agent finishes, fails, needs approval, or asks a question. Tap the alert to open its thread.

## Set up notifications

1. [Pair your phone](./remote-access.md#pair-through-the-encrypted-relay) with a running Supaterm host. Choose **Full access**, **Read only**, or custom permissions with **View environment**. Keep the host running and online.
2. On your phone, open **Settings → Notifications** and turn on **Device notifications**. Allow notifications when prompted and keep Supaterm open until setup finishes. Android requires Google Play services.
3. Tap **Send test notification**. Look for **Notifications are working** on your phone.

Set this up once per phone. Each compatible environment enrolls when it connects, including ones you pair later.

Turn on **Only when a thread needs you** to skip successful runs and keep approvals, questions, and failures. Each host picks up changes when it connects. Supaterm skips banners for the thread you’re viewing on this phone.

## Live updates and widgets

Live updates show one lock screen card per environment. Requests come first, followed by running threads and up to a minute of recent results. You can keep alerts without enabling cards.

- On iPhone, enable **Live Activities**. Start a run on your phone or open Supaterm during a run. The **Agent activity** Home Screen widget shows the last status the app saw and can lag behind the card.
- On Android 8 and later, enable **Ongoing agent activity**. Cards can start in the background. On Android 16 and later, enable **Agent Live Updates** and check **Live Update settings** if the status chip is missing.
- To keep silent progress only on Android, leave **Live activity** on and disable **Thread notifications** in Android’s notification settings for Supaterm.

## If alerts don’t arrive

Use the preview or production app. If you see **Open settings**, allow notifications there, then return to Supaterm and check that **Device notifications** is on.

If a host appears under **Retry setup**, tap it to try again. If no host is available, check that it’s online, up to date, and connected with permission to view threads.

## Privacy and turning off notifications

Your host encrypts thread names, projects, and models for your phone. Delivery services see routing and timing, including when live updates end. Lock screen previews can reveal decrypted details. If decryption fails, iOS may show a generic alert.

Turn off **Device notifications** to stop alerts on this phone. If offline, reopen Supaterm when connected to finish turning off delivery. To disconnect from one host entirely, revoke the phone under **Settings → Sharing & access → Authorized clients** on that host.
