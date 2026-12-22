# Share links

Share one thread with other people in their browser. They need no Supaterm account, app or sign-in: whoever opens the link is in. Several people can use the same link at once.

## Before you share

- Turn on **Settings → Labs → Guest links** on the host. Turning it off pauses every link on that host until you turn it back on.
- Keep the [Encrypted Relay](./remote-access.md#pair-through-the-encrypted-relay) on, which it is by default. To share over your tailnet instead, turn on [Tailscale HTTPS](./remote-access.md#tailscale-https).

## Share a thread

1. Open the thread's menu or the command palette and choose **Share thread**. On mobile, long-press the thread.
2. Choose what people with the link can do:
   - **Can view**: follow the thread live. They cannot send anything.
   - **Can edit**: also send messages, stop the agent, and answer its approvals and questions.
3. If the host has Tailscale HTTPS, choose who can open it. **Anyone with the link** goes through the Encrypted Relay. **People on your tailnet** opens your Tailscale address, so their device must be on your tailnet.
4. Copy the link and send it.

Anyone who has the link can pass it on, and you cannot see who opened it. **Can edit** messages run in the thread's current permission mode, like yours. On a thread with **Full access**, that lets anyone with the link have the agent run commands on your computer, so send those links only to people you trust with it.

A link works for 24 hours, and only while your computer is on and connected. Choose **Share thread** again to copy the same link. Changing what people can do, or who can open it, creates a new link and ends the old one.

## Stop sharing

Choose **Stop sharing** on the thread to end the link at once for everyone. Archiving the thread also ends it. Raising the thread's permission mode ends a **Can edit** link, so nobody gets a higher permission mode than the one you shared. A mode you pick in the composer takes effect with your next message, and the link ends then.

When a **Can edit** link ends or expires, guest messages that have not started are cancelled. A turn that is already running keeps running.

Turning off the Encrypted Relay or Tailscale HTTPS pauses the links that use it. They resume if it comes back before they expire.

## What guests can see and do

- **See**: the thread's messages, attachments, agent replies, images, reasoning, plans, questions and command output, as you see them. Anything the agent printed is visible, so share only threads you are comfortable showing.
- **Do not get**: diffs or the text of file changes, the file browser, the terminal, forking, reverting, or any other thread. Guests see the thread's model and cannot change it or the permission mode.
- **Answers**: with **Can edit**, approve or decline one command, file read, file change or permission request, and answer the agent's questions, on Claude and Codex threads. A choice that lasts beyond the one request, and any request a subagent raised, stays with you.
- **Attachments**: up to 4 files and 10 MB per message, and 100 MB in total per link.
- **Voice**: with **Can edit**, when the host has a speech model installed, guests can dictate. The host turns the recording into text in their draft, and nothing is sent until they send it.

You and the agent see guest messages marked as a guest's.

## Privacy

Through the Encrypted Relay, the thread travels end to end encrypted between your computer and each guest's browser. The relay cannot read it. The page itself is served from `share.supaterm.com`, and the part of the link that opens the thread stays in the browser and is never sent to that site. Your computer's network address is not shared with guests.

An administrator can turn share links off by locking the Labs switch (`guestSharingEnabled`) in a [managed policy](./managed-policy.md). A policy without `remote` in `clients` turns them off too, because a guest is a remote client. A policy that turns the relay off leaves only tailnet links. Either way existing links pause, and you can still stop sharing.
