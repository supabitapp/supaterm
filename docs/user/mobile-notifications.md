# Mobile notifications

Get an alert on your phone when an agent finishes, fails, needs approval, or asks a question. Tap the alert to open its thread.

## Set up notifications

1. [Pair your phone](./remote-access.md#pair-through-the-encrypted-relay) with the computer running Supaterm. Choose **Full access**, **Read only**, or custom permissions with **View environment**. Keep Supaterm running on that computer or use the [background service](./background-service.md).
2. In Supaterm on your phone, open **Settings → Notifications** and turn on **Device notifications**. Allow notifications when prompted and keep Supaterm open until setup finishes. Android requires Google Play services.
3. Use **Send test notification** to test delivery from a connected environment. Look for **Notifications are working** on your phone.

Set this up once per phone. Notifications apply to all compatible environments, including those you pair later.

Turn on **Only when a thread needs you** to skip successful runs and keep approvals, questions, and failures. Each environment picks up changes when it connects. Supaterm skips banners for the thread you’re viewing on this phone.

## Live updates and widgets

Live updates show one lock screen card per environment. Requests come first, followed by running threads and up to a minute of recent results. You can keep alerts without enabling cards.

- On iPhone, enable **Live Activities**. Start a run on your phone or open Supaterm during a run. Add the **Agent activity** widget to your Home Screen or Lock Screen. It shows the last status the app saw and can lag behind the card.
- On Android 8 and later, enable **Ongoing agent activity**. Cards can start in the background. On Android 16 and later, the switch is called **Agent Live Updates**. If the status chip is missing while a thread needs you, check **Live Update settings**.
- To keep silent progress only on Android, leave **Live activity** on and disable **Thread notifications** in Android’s notification settings for Supaterm.

## If alerts don’t arrive

If you force-stopped Supaterm in Android settings, reopen the app to resume notifications.

If you see **Open settings**, allow notifications there, then return to Supaterm and check that **Device notifications** is on.

If an environment is listed under **Retry setup**, tap **Retry setup**. If none are available, check that the computer is online, Supaterm is up to date, and your phone has **View environment** access.

## Privacy and turning off notifications

Each environment encrypts thread names, projects, and models for your phone. Delivery services see routing and timing, including when live updates end. Lock screen previews can reveal decrypted details. If decryption fails, iOS may show a generic alert.

Turn off **Device notifications** to stop alerts on this phone. If offline, reopen Supaterm when connected to finish turning off delivery. To disconnect your phone from one environment entirely, revoke its access under **Settings → Sharing & access → Authorized clients** on that computer.
