# Guest links

Share a thread with a link. Anyone who has the link can open the thread in their browser, with no Supaterm account or app. You choose whether they can only watch, suggest messages, or send them straight to the agent.

## Before you share

- Turn on **Settings → Labs → Guest links** on the host. Turning it off pauses every guest link on that host until you turn it back on.
- Keep the host online while people use the link. Choose how they connect when you create it.
  - **Encrypted Relay** works over the internet without installing anything. It needs the Encrypted Relay enabled on the host and a supported Supaterm relay.
  - **Tailscale HTTPS** works for people on your tailnet. Turn on [Tailscale HTTPS](./remote-access.md#tailscale-https) first.

An Encrypted Relay link opens the viewer at `guest.supaterm.com`. The viewer and your host exchange end-to-end encrypted data through the relay. The secret stays in the part of the link after `#`, which browsers do not send to websites. As with any hosted web app, you trust the code the site delivers. The viewer can read the thread and the relay can observe connection metadata. Interactive HTML previews are unavailable over this connection.

## Share a thread

1. Open the thread's menu or the command palette and choose **Share thread**. On mobile, long-press the thread.
2. Choose what anyone with the link can do:
   - **Can view**: they watch the thread.
   - **Can suggest**: each message they send waits at the end of the thread, and the thread shows **Request** in the sidebar. Choose **Send** to run it as a normal turn or **Dismiss** to drop it. A dismissed message disappears for guests too. A long message shows its start, and you open it with **Show all** before you can send it.
   - **Can send**: their messages go straight to the agent. They can also stop the agent and answer its approvals and questions.
3. Choose **Create link**, then **Copy link**.

A thread has one link, and it keeps working until you stop sharing. Open **Share thread** again to copy it, see who is here, or change what guests can do. A change applies at once to everyone on the link.

Everyone enters a name when they join, and the name shows on their messages. Names are not checked, so two people can use the same one. Reopening the link in the same browser returns as the same guest.

> **Warning:** With **Can send**, anyone who gets the link can run commands on your computer through the agent, in the thread's current permission mode. It goes back to **Can suggest** after 24 hours, and whenever you raise the thread's permission mode.

## Stop sharing

- **Stop sharing** ends the link at once for everyone. Archiving the thread also ends it.
- **Reset link** replaces the link, for example when it reached someone it should not have. Everyone has to join again with the new one. Messages waiting for you stay.

You cannot remove one person, because they could open the link again. Reset the link and send the new one to the others.

When guests can no longer send, their messages that have not started are cancelled. A turn that is already running keeps running.

Turning off the connection you chose pauses the link. It resumes when the same relay or Tailscale address returns.

## What guests can see and do

- **See**: the thread's messages, attachments, agent replies, images, reasoning, plans, questions and command output, as you see them, and each other's messages. Anything the agent printed is visible, so share only threads you are comfortable showing. Guests see how many others are here. Only you see everyone's names in one list.
- **Do not get**: diffs or the text of file changes, the file browser, the terminal, forking, reverting, or any other thread. A guest sees the thread's model and cannot change it or the permission mode.
- **Answer at Can send**: approve or decline one command, file read, file change or permission request, and answer the agent's questions, on Claude and Codex threads. A choice that lasts beyond the one request, and any request a subagent raised, stays with you.
- **Attach**: up to 4 files and 10 MB per message. Waiting suggestions hold up to 100 MB in total, and guests can send up to 500 MB each time you turn on **Can send**. Dismissing a suggestion, or stopping sharing while suggestions wait, deletes their files.
- **Wait**: each guest can have 3 suggestions waiting for you, and a link 30. At **Can send**, each guest can have 3 messages waiting behind running work, and a link 10.
- **Dictate**: when the host has a speech model installed and guests can send messages. The host turns the recording into text in the guest's draft, and nothing is sent until they send it.

About 100 people can have one Encrypted Relay link open at once, and a host can have 50 of these links. Your host sends the thread to each of them, so a slow upload connection may allow fewer.

An administrator can turn guest links off by locking the Labs switch (`guestSharingEnabled`) in a [managed policy](./managed-policy.md). A policy without `remote` in `clients` turns them off too, because a guest is a remote client. Either way existing links pause, and you can still stop sharing.

Links made before links could be reused have ended. You can still answer messages waiting on them.
