# Open a thread on another device

Open one thread in a browser on your phone or another computer with a link. The browser needs no Supaterm app, pairing or sign-in: whoever opens the link is in. The same link works on several devices at once.

## Before you start

- Turn on **Settings → Labs → Open on another device** on the host. Turning it off pauses every link on that host until you turn it back on.
- Keep the [Encrypted Relay](./remote-access.md#pair-through-the-encrypted-relay) on, which it is by default.

## Get a link

1. Open the thread's menu or the command palette and choose **Open on another device**. On mobile, long-press the thread.
2. Choose what the link allows:
   - **View only**: follow the thread live. Nothing can be sent.
   - **View and control**: also send messages, stop the agent, and answer its approvals and questions.
3. Choose when it expires: after 1 hour, 24 hours or 7 days.
4. Copy the link and open it on the other device.

Anyone who has the link can use it and pass it on, and you cannot see who opened it. **View and control** messages run in the thread's current permission mode, like yours. With **Full access**, commands run without asking. In other modes, whoever has the link can approve the agent's requests on Claude and Codex threads. Treat a **View and control** link as a way to run commands on your computer, and keep it to yourself.

A link works until it expires, and only while your computer is on and connected. To get the same link again, select **Link on** in the thread's header, or above the composer on mobile. Changing what the link allows or how long it lasts creates a new link and ends the old one.

## Turn off the link

Choose **Stop sharing** on the thread to end the link at once, everywhere it is open. To review active links and stop sharing from one place, open **Settings → Sharing & access → Shared threads**. On mobile, tap a thread to see its options.

Archiving the thread also ends the link. Raising the thread's permission mode ends a **View and control** link, so a link never gets a higher permission mode than the one it was made with. A mode you pick in the composer takes effect with your next message, and the link ends then.

When a **View and control** link ends or expires, messages sent through it that have not started are cancelled. A turn that is already running keeps running, along with any message it has taken in.

Turning off the Encrypted Relay pauses every link, and the thread shows **Link paused**. They resume if it comes back before they expire.

## What the link shows and allows

- **Shows**: the thread's messages, attachments, agent replies, images, reasoning, plans, questions and command output, as you see them. The top of the page names the project, branch and machine. Anything the agent printed is visible, so make links only for threads you are comfortable showing.
- **File changes**: a **View and control** link shows what each edit changes, including one waiting for approval when the agent gives a preview. A **View only** link names the changed files and leaves out the text.
- **Leaves out**: the file browser, the terminal, forking, reverting, or any other thread. The page shows the thread's model and cannot change it or the permission mode. A link to a [captain](./subagents.md#captains-beta) shows what the captain's chat shows, without its hidden work or its threads.
- **Answers**: with **View and control**, approve or decline one command, file read, file change or permission request, and answer the agent's questions, on Claude and Codex threads. A choice that lasts beyond the one request, and any request a subagent raised, stays in the app.
- **Messages**: with **View and control**, a message sent while the agent is working [steers](./composer.md#send-while-the-agent-is-working) the running turn when the agent supports it. Otherwise it waits for the turn to end. On an agent that takes only text while it works, a message with files restarts the turn. The follow-up setting in the app does not apply to the link. You can cancel your own message until it starts.
- **Skills**: with **View and control**, type `$` to pick one of the skills you have in the app.
- **Alerts**: the browser tab counts the requests waiting for you. On a computer, select the bell to also get a notification.
- **Attachments**: up to 4 files and 10 MB per message, and 100 MB in total per link.

In the app, these messages are labeled **Via link**. The agent is told they came through the thread's link, not who sent them.

## Privacy

Through the Encrypted Relay, the thread travels end to end encrypted between your computer and each browser that opens the link. The relay cannot read it. The page itself is served from `share.supaterm.com`, and the part of the link that opens the thread stays in the browser and is never sent to that site. Your computer's network address is not revealed.

An administrator can turn this off by locking the Labs switch (`guestSharingEnabled`) in a [managed policy](./managed-policy.md). A policy that turns the relay off, or leaves `remote` out of `clients`, turns it off too. Existing links pause, and you can still turn them off.
