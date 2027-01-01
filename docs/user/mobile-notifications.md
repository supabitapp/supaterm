# Mobile notifications

Get an alert on your phone when an agent finishes, fails, needs approval, or asks a question. Tap the alert to open its thread.

## Set up notifications

1. [Pair your phone](./remote-access.md#pair-through-the-encrypted-relay) with the computer running Supaterm. Choose **Full access**, **Read only**, or custom permissions with **View environment**. Keep Supaterm running on that computer or use the [background service](./background-service.md).
2. In Supaterm on your phone, open **Settings → Notifications** and turn on **Device notifications**. Allow notifications when prompted and keep Supaterm open until setup finishes. Android requires Google Play services.
3. Under **Paired environments**, tap **Send** next to the environment you want to test. Look for **Notifications are working** on your phone.

Set this up once per phone. Notifications apply to all compatible environments, including those you pair later.

Turn on **Only when a thread needs you** to skip successful runs and keep approvals, questions, and failures. Each environment picks up changes when it connects. Supaterm skips banners for the thread you’re viewing on this phone.

When runs finish successfully on several computers at once, Supaterm can group them into one notification. It waits up to two seconds to collect the results. Tap the summary to open the first thread. Approvals, questions, and failures skip this wait.

While you use Supaterm on a computer, an alert for a successful turn can wait up to two minutes before grouping. Reading the thread on any device first skips it. To skip the two-minute hold, turn off **Hold phone alerts while you're at your computer** in **Settings → General** on a computer or **Settings → Notifications** on the phone.

Reading a thread on any device removes its notifications from your phone, including requests that still need an answer. A summary stays until you’ve read all its threads. iOS can delay this while Supaterm is in the background, and skips it if you force-quit the app.

## Live updates and widgets

Live updates are on by default and separate from ordinary alerts. Each has its own switch in **Settings → Notifications**: **Live Activities** on iPhone, **Agent Live Updates** on Android 16 or later, or **Ongoing agent activity** on Android 8–15. Leave **Device notifications** off to follow progress without alerts. On Android, live updates still need notification permission.

The lock screen card and **Agent activity** widget list up to five threads across environments. Approvals and questions come first, followed by failures, finished runs, and running agents. On iPhone, tap a thread on the card to open it. On Android, tap the card to open the first thread. Results stay visible until you open the thread, for up to 15 minutes. A waiting request stays for up to a day. If a computer stops reporting, its running threads are marked out of date. The iPhone card also shows when the computer last confirmed each request.

- On iPhone, the Live Activity follows the machine filter in Chats. Choose **All environments** to see every machine on the card. The filter leaves alerts and widgets unchanged.
- On iPhone, start a run on your phone or open Supaterm during a run to see the card. iOS limits how long a card can stay on the Lock Screen. If cards never appear, update Supaterm on both the phone and the host.
- On Android 8 and later, live updates can start in the background. On Android 16 and later, if the status chip is missing while a thread needs you, check **Live Update settings**.
- Add the **Agent activity** widget to your Home Screen. It ranks threads from every connected environment, works with live updates off, and shows what the app saw when you last used it.

## If alerts don’t arrive

If you force-stopped Supaterm in Android settings, reopen the app to resume notifications.

If you see **Open settings**, allow notifications there, then return to Supaterm and check that **Device notifications** is on.

Under **Paired environments**, check the status next to your environment.

- **Retry setup**. Tap it, then tap **Send** when it appears.
- **Not connected**. Reconnect to the environment.
- **Update Supaterm on this computer**. Update Supaterm on that computer.
- **No notification access**. Give your phone **View environment** access on that computer.
- **Live Activity reconnecting**. Keep Supaterm open for a moment while it registers the card again.

## Privacy and turning off notifications

Each environment encrypts thread names, projects, and models for your phone. Delivery services see routing and timing, including which alerts qualify for completion summaries and when live updates end. They also see when Supaterm removes notifications you’ve read, but not which threads. On iPhone, they also see which updates have high priority and whether an environment is waiting on you. Lock screen previews can reveal decrypted details. If decryption fails, iOS may show a generic alert.

Turn off **Device notifications** and live updates to stop delivery to this phone. If offline, reopen Supaterm when connected to finish turning off delivery. To disconnect your phone from one environment entirely, revoke its access under **Settings → Sharing & access → Authorized clients** on that computer.
