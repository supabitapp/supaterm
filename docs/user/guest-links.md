# Guest links

Share one thread with another person in their browser. They need no Supaterm account or app. You choose whether their messages wait for you or go straight to the agent.

## Before you share

- Turn on **Settings → Labs → Guest links** on the host. Turning it off pauses every guest link on that host until you turn it back on.
- Keep the host online while the guest uses the link. Choose how they connect when you share the thread.
  - **Tailscale HTTPS** is selected by default. Turn on [Tailscale HTTPS](./remote-access.md#tailscale-https) and make sure your guest can reach your tailnet.
  - **Encrypted Relay** lets a guest join from a browser over the internet without installing anything. This option needs the Encrypted Relay enabled on the host and a supported Supaterm relay. Send the link privately. The first browser to join claims it.

A relay link opens the viewer at `guest.supaterm.com`. The viewer and your host exchange end-to-end encrypted data through the relay. The invitation stays in the part of the link after `#`, which the browser does not send to the website. As with any hosted web app, you trust the code the site delivers. The viewer can read the thread and the relay can observe connection metadata. Interactive HTML previews are unavailable over this connection.

To reconnect, reopen the original link in the same browser profile. Clearing site data or closing a private browsing session loses the key. Ask the owner for a new link if that happens.

## Share a thread

1. Open the thread's menu or the command palette and choose **Share with guest**. On mobile, long-press the thread.
2. Choose what the guest can do:
   - **Can suggest**: each message they send waits at the end of the thread, and the thread shows **Request** in the sidebar. Choose **Send** to run it as a normal turn or **Dismiss** to drop it. A dismissed message disappears from the guest's page too. A long message shows its start, and you open it with **Show all** before you can send it.
   - **Can send**: their messages go straight to the agent. They can also stop the agent and answer its approvals and questions.
3. Send the link to one person. It works in one browser and expires after 24 hours.

A guest's message runs in the thread's current permission mode, like one of yours. The agent is told that the message came from the guest.

To change what a guest can do, create a new link. A new link ends the current one.

## Stop sharing

Choose **Stop sharing** on the thread to end the link at once. Archiving the thread or creating a new link also ends it. Raising the thread's permission mode ends a **Can send** link, so a guest never gets a higher permission mode than the one you shared. A mode you pick in the composer takes effect with your next message, and the link ends then.

When a **Can send** link ends or expires, messages the guest sent that have not started are cancelled. A turn that is already running keeps running.

Turning off the connection you chose pauses the link. It resumes if the same relay or Tailscale address returns before the link expires.

## What a guest can see and do

- **Sees**: the thread's messages, attachments, agent replies, images, reasoning, plans, questions and command output, as you see them. Anything the agent printed is visible, so share only threads you are comfortable showing.
- **Does not get**: diffs or the text of file changes, the file browser, the terminal, forking, reverting, or any other thread. A guest sees the thread's model and cannot change it or the permission mode.
- **Answers at Can send**: approve or decline one command, file read, file change or permission request, and answer the agent's questions, on Claude and Codex threads. A choice that lasts beyond the one request, and any request a subagent raised, stays with you.
- **Attachments**: up to 4 files and 10 MB per message. Waiting suggestions hold up to 20 MB in total, and a **Can send** link carries up to 100 MB in total. Dismissing a suggestion, or ending the link while suggestions wait, deletes their files.
- **Waiting messages**: up to 3 suggestions waiting for you, or 3 sent messages waiting behind running work.
- **Voice**: when the host has a speech model installed, the guest can dictate. The host turns the recording into text in the guest's draft, and nothing is sent until they send it.

An administrator can turn guest links off by locking the Labs switch (`guestSharingEnabled`) in a [managed policy](./managed-policy.md). A policy without `remote` in `clients` turns them off too, because a guest is a remote client. Either way existing links pause, and you can still stop sharing.
