# Messages and context

Use the composer to send prompts, attach files, reference threads or pull requests, invoke skills, and steer or queue follow-ups.

## Limits and large pastes

- **Message length**: Up to 120,000 characters. Longer drafts stay in the composer so you can shorten or split them.
- **Large pastes**: Pasting 32 KiB or more of text (or any paste that would exceed the message limit) turns it into a text-file attachment so it doesn't fill the model context. Use `Cmd+Shift+V` (Apple) or `Ctrl+Shift+V` (elsewhere) to paste inline instead.
- **Tables in replies**: On web and desktop, open a table's copy menu and choose **Copy as PNG** or **Copy for chat apps**.

## Formatting

The composer renders Markdown as you type and shows the raw markers when your cursor enters styled text. The agent receives exactly the Markdown you typed, and `#1234` without a space still looks up a pull request.

- Turn off live styling, list continuation and nesting, and wrapping of selected text in **Settings → Chat → Rich text composer**.
- Lines starting with `- `, `1. `, `- [ ] `, `> `, `# `, or `---` become lists, task lists, quotes, headings, and rules. ` ``` ` followed by Enter opens a code block.
- In lists and quotes, `Shift+Enter` continues (or moves out a level on an empty line), and `Tab` / `Shift+Tab` nests or un-nests the item.
- In code blocks, `Enter` keeps indentation, `Tab` / `Shift+Tab` indents the selected lines, and a closing ` ``` ` plus Enter (or two blank lines) leaves the block. `Backspace` at the start turns it back into plain lines. Choose the language in the block's corner.

## Attach files

Attach up to **100 files** per message:

- **Images**: Up to 10 MiB each, 80 MiB total per message. HEIC/HEIF photos are converted to JPEG, and large images are resized by default. To keep the original dimensions when the file fits, turn off **Resize image attachments** in **Settings → Chat** on this device.
- **WAV audio** goes directly to Codex models that accept audio, up to 50 MiB in total. Other models receive the file path.
- **Other files (including videos)**: Up to 50 MiB each, subject to the environment's limit. On web and desktop, you can attach files up to 2 GiB each on this computer or over a direct LAN or Tailscale connection. Video attachments pass a file path. Only [Antigravity](./providers-antigravity.md#skills-and-attachments) sends supported videos natively to Gemini models.

Files upload to the environment's machine as soon as you attach them. Provider and model limits still apply, including images already in the conversation.

- **Web and desktop**: Drag, paste, or pick files. Reloading before an upload finishes requires attaching that file again. To mark up an image, open its preview and choose **Draw on image**.
- **Mobile**: Choose **Take photo** to capture an image in the composer. You can also pick files, share into Supaterm from another app's share sheet, or drag images in Android split screen.

In the desktop app, when the thread's environment runs on this computer, drag a folder onto the composer or choose **Folder…** from the attach button to add its path. Nothing is uploaded, so there is no size limit; the agent reads the folder in place.

## Send while the agent is working

Choose your default in **Settings → Chat → Follow-up behavior** (per client, also on mobile):

- **Queue**: Holds the message on the server for a later turn. You can edit or remove it before it sends. Use **Move up** or **Move down** to change the order of queued messages.
- **Steer**: Injects the message into the running turn when the agent supports it. Agents that read steers between steps may finish a command first. If you send several steers in a row, the label below the last one tells you how many are still waiting to be read. Failed and cancelled messages have their own labels.

Shortcuts while a turn is running:

- **Opposite action**: `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux). If your **Send shortcut** already requires `Cmd/Ctrl+Enter`, add `Shift`. On mobile, long-press the send button, or use `Cmd+Return` (`Ctrl+Return` on Android) on a hardware keyboard.
- **Send oldest queued message now**: `Ctrl+Enter` outside the terminal and other text inputs (in the composer, while typing on macOS or when empty on Windows/Linux), or `Cmd+Shift+Enter` (macOS) / `Ctrl+Shift+Enter` (Windows/Linux) from anywhere outside the terminal. Your draft stays intact. Remap `thread.steerQueuedMessage` in **Settings → Keybindings**.
- **Edit most recently queued message**: `ArrowUp` in an empty composer, or `Option+Up` (macOS) / `Alt+Up` (Windows/Linux) at the start of a non-empty one (`thread.editQueuedMessage`).

Slash commands such as `/compact` or `/context` wait for the current turn to finish rather than steering into it. [Goal](#goals) commands are the exception. Skills steer into it, except Claude skills set to `disable-model-invocation`, which wait.

## Queue messages offline

Web, desktop, and mobile save sent messages locally until the environment accepts them, so you can queue messages in an existing thread or start a task in a project you have already opened. Pending messages and their attachments survive app restarts and send after reconnecting. Approvals and question answers need a live connection.

- Messages sent into a task that hasn't started yet follow it once it starts, and are removed if you cancel or delete the task.
- Edit or cancel a pending message before delivery starts. If a connection drops mid-send, Supaterm keeps the message until it can confirm delivery.
- When an offline worktree task's base branch is unavailable, Supaterm uses the repository's default branch after reconnecting. An explicit branch choice stays selected.

## Custom models and defaults

On mobile, tap the model name to pick another model from the same provider. Choose **Search models** to browse other providers or star a model to keep it at the top. Open **Options → Thread settings** there to change provider options and permissions.

Tap the reasoning level beside the model to change it. When a slider appears, tap a dot or drag to a level. Tap the model above the slider to switch models, or **…** for more reasoning options. Tap outside the picker to return to your draft.

- **New thread model**: New threads use the project's default model, or the environment's if the project has none or its provider is turned off. Set either in **Settings → Threads** on web or desktop. With no default set, web and desktop reuse the current thread's model or your last pick, and mobile reuses the last model you picked for a new thread. If there is nothing to reuse, Supaterm chooses a model automatically.
- **Remembered options**: Supaterm remembers the options you last used with a model. Leaving reasoning level or service tier unset uses the provider's default.
- **Fast modes**: Click the bolt to toggle fast mode. On web and desktop, when a model offers both Fast and Ultrafast, clicking lets you pick one, and `Option`-click (`Alt`-click) toggles Ultrafast directly. On mobile, long-press the bolt to choose a service tier.
- **Custom models**: Add unlisted models under **Models** on a provider's page in **Settings → Providers** (not supported for Antigravity, which uses its account catalog).
- **Rename a built-in model across all clients**: Add an entry in the server's `userdata/settings.json`:

```json
{
  "providerInstances": {
    "codex": {
      "driver": "codex",
      "config": { "customModels": [{ "slug": "gpt-5.5", "name": "Team GPT" }] }
    }
  }
}
```

## Quote an assistant response

Select a passage in an assistant response or a [page the agent published](./html-renders.md) and choose **Quote**. Add a comment if you want to explain what to change. Your message shows a short excerpt followed by your comment.

On web and desktop, hover over the excerpt to read the full quote, select it to return to the source, or use the pencil to edit your comment. On mobile, tap the excerpt to read the quote or choose **Go to message**. You can edit the comment while the quote is in your draft.

Quoted text and comments count toward the message length limit and are preserved across copy/paste and [stashed prompts](#prompt-stash). If the source changes, the saved quote stays readable.

## Reply to an assistant response

On web and desktop, hover an assistant response and choose **Reply**. A **Replying to** bar above the composer previews the response; close it to cancel. The agent gets the response's opening plus a way to read the whole thing, so replying to a long response costs no more than a short one. Mobile shows replies but cannot start one.

## Recall a sent prompt

On web and desktop, press `ArrowUp` in an empty composer to recall earlier prompts in the thread. Older prompts load as you reach them. Press `ArrowDown` to move forward. Recall restores the prompt text with its thread, machine, and model mentions, but not attachments or other context. While messages are queued, `ArrowUp` edits the newest [queued message](#queued-messages) instead. Editing a recalled prompt turns it into a normal draft.

## Suggested next prompt

After a turn completes, the empty composer can show the message you are likely to send next, for providers that support it. Press `Tab` or `ArrowRight` to accept it or `Escape` to dismiss it; on mobile, tap the suggestion button beside the composer. A suggestion only fills the draft; it is never sent for you.

- Suggestions are on by default. Turn them off in **Settings → Threads → Suggest next prompt** (**Next prompt suggestions** on mobile). Each environment keeps its own setting.
- Each suggestion reuses the turn's prompt cache, so it costs little, and predictions never run tools. Codex makes one small extra request after each completed reply. Claude skips the start of a thread.
- No suggestion appears after an error or in a thread another agent delegated.

## Edit an earlier prompt

On web and desktop, select **Edit from here** under a sent message to rewind the conversation to before that message and return it, with its attachments, to the composer:

- **Revert and keep changes**: Rewinds the conversation only.
- **Revert files too** (**Revert repositories too** in a [multi-repo project](./multi-repo-projects.md)): Also restores workspace files to the checkpoint before that message, including your own edits. Only offered for worktree threads, and refused when another thread or agent session uses that directory, a folder inside it, or a folder containing it.

Rewinding removes later messages from the active thread and provider history (requires provider rewind support), but cannot undo external actions or separate provider memory.

## Prompt stash

On web and desktop, press `Cmd+S` (macOS) or `Ctrl+S` (Windows/Linux) to stash the current draft and its attachments (wait for uploads to finish first). Press the same shortcut in an empty composer to restore the stash, or open the stash menu if you have several. While editing a [queued message](#queued-messages), the shortcut moves it from the queue into the stash.

- **Send all** (press twice) in the stash menu sends each stash as its own queued message, oldest first.
- Delete a stash by pressing its **X** twice.
- Holds up to 100 prompts in browser storage; stashes are never deleted automatically.
- Stashes with uploaded files must be restored in their original environment. Uploads expire after 24 hours; use **Attach again** or remove expired files before sending.

## Voice input

Dictate into the composer with the microphone button or `Ctrl+M` (web and desktop), or press Send while recording to queue the recording as a voice message. Audio stays on-device or goes only to an environment or provider you choose in **Settings → Voice**. See [Voice input](./voice-input.md) for setup, voice messages, mobile dictation, and microphone priority.

## Queued messages

Queued messages appear at the end of the thread (web and desktop) or above the composer (mobile). From a queued message you can:

- **Send now**: Sends it immediately, into the running turn if there is one (a slash command moves to the front of the queue instead).
- **Edit**: Opens the message and its attachments in the composer without losing your existing draft. Save with the checkmark, or press `Escape` to leave it unchanged.
- **Remove**: Discards the queued message (press its **X** twice on web and desktop).

Queued messages pause in order when you stop the agent, the server restarts, or you choose **Edit from here** on a turn that hit a usage limit. Press **Resume** in an empty composer, or send a new message, to continue. Claude, Codex, Cursor, and OpenCode continue natively without a new prompt; other providers receive "Continue where you left off."

An agent that doesn't respond to **Stop**, for example because the machine is out of memory, shows **Agent not responding to Stop** with a **Force stop** button that ends the turn and kills its processes.

When a turn ends with commands, monitors, or subagents still running, a line at the end of the thread shows what's running. **Stop** ends it; select a command to watch its live output or a subagent to open it.

If a restart interrupts `/compact` and [**Continue threads after restarts**](./updating.md#continue-threads-after-restarts) is on, Supaterm retries the compaction. Once it succeeds, messages that were waiting for it send in order. Messages you had already paused stay paused.

## Commands and skills

Type `/` at the start of a message for commands, or `$` anywhere for skills from the selected environment and provider. Later in a message, `/` suggests skills and [`/secret`](./secrets.md#add-a-secret-to-a-message), so paths like `/tmp` stay as typed unless you pick a suggestion.

Type `:skill-name` to use the same skill picker as a text expander on web, desktop, or mobile. Choosing a local skill inserts its instructions into your draft, without the YAML metadata. Edit or remove the text before sending; the skill file stays available for reuse. Unreadable or truncated files leave your draft unchanged. Remote-only skills still use `$` invocation.

- Skills also appear in the `/` menu unless you turn off **Settings → Chat → Show skills in slash menu**.
- `/compact` reduces context usage when the provider supports it. Web and desktop also offer compaction from the context meter. To prepare a shorter context while the agent works, turn on **Background compaction** in **Settings → Labs** for the environment. Claude and Pi may use extra tokens to prepare a summary. Codex requires remote compaction v2 and picks up changes on the next turn. For automatic idle compaction on Claude, see [compact long conversations](./providers-claude.md#compact-long-conversations).
- `/clear` starts a fresh provider session in the same thread. Earlier messages and diffs stay visible above a **New session** divider.
- `/fork` forks the thread from its latest finished turn and opens the fork, like **Fork thread** in the thread details or command palette.
- Codex picks up [MCP server changes](./tools.md#mcp-servers) from **Settings → Tools** on your next message once background work finishes. If a change to skills, plugins, or MCP servers hasn’t taken effect, run **Restart agent session** from the command palette.
- Install Supaterm's optional `supaterm-advisor` and `supaterm-commitee` skills with **Install** in **Settings → Skills** (web and desktop) or **Settings → Threads** (mobile). They link into each provider's native skill folder on the selected environments; **Uninstall** removes them.

## Goals

With Codex, Claude, and OpenCode 2.2.5+, send `/goal <criteria>` (for example, `/goal all tests in packages/api pass`) so the agent keeps working across turns until the goal is met. The thread shows the goal and its progress while it works.

- `/goal` shows the current goal; `/goal clear` removes it.
- Codex and OpenCode support `/goal pause` and `/goal resume` (stopping pauses the goal).
- On Claude, stopping ends the current turn but keeps the goal active for your next message.
- Sending a new goal or `/goal resume` while working interrupts the current turn unless queued; `/goal clear` and `/goal pause` interrupt only when the agent is actively working on the goal.

## Context in your message

On web and desktop, drag a file from an answer or the file tree, a thread, a side chat, a subagent, a pull request, an issue, or a web link onto the conversation or composer. The reference lands at your cursor in that pane’s draft. For a thread from the sidebar, drop it in the middle of the conversation. The edges [split the chat](./thread-sidebar.md#open-threads-side-by-side), and the header opens the thread in that pane.

You can also choose **Add to message** from the item’s menu. On mobile, touch and hold a link or side chat to open its menu.

Attached context (files, terminal excerpts, diff and file review comments, preview annotations, pull requests, and threads) appears as inline chips at your cursor. Select a chip to inspect or open its source. Copy/paste and the [prompt stash](#prompt-stash) carry chips across drafts; a chip whose context is no longer available shows a dashed outline.

- **Pull requests (`#`)**: On web and desktop, type `#` to browse recent PRs in the current repository (linked PRs appear first), type digits to match by number, or type a word to search by text. You can also drag a PR from the thread's linked pull requests panel.
- **Threads (`@`)**: Type `@` and part of a thread title to reference a thread on the same server or a linked machine. On web and desktop you can also drag threads from the sidebar, or paste a thread copied with **Copy thread**. The prompt carries only a reference; the agent reads the thread on demand. Dropping a thread from an unlinked environment attaches a transcript file instead.
- **Machines (`@`)**: Type `@` and part of a machine's name so a prompt like "run the suite on @vps" works there once the machine is [linked](./remote-access.md#link-another-environment).
- **Projects (`@`)**: Type `@` and part of a project name to insert its folder path, even outside the current workspace. The thread keeps its own workspace, and the agent's file access permissions still apply.
- **Files (`@`)**: Type `@` and part of a path to reference a file or folder in the workspace.
- **Models (`@`)**: Type `@` and part of a model or provider name (for example `@opus` or `@claude:opus`) to name a model in your prompt, such as for delegation, without changing the thread's model.
- **Images vs. files**: Images keep a thumbnail shelf above the composer plus inline chips; files live only as inline chips (deleting the last chip removes the file).

## Attached files

Select any file chip in a draft or sent message to preview it: syntax-highlighted code and JSON, rendered or raw Markdown, HTML, CSV, and TSV, audio playback, and ZIP folder browsing. Select **Load anyway** when a file exceeds the preview limit. On mobile, documents open in the file screen with **Copy contents**, **Save or share**, and **Open in file viewer**.

When a preview asks for a file password, enter it and select **Unlock**. Supaterm uses the password on your device. Web and desktop can unlock supported PDF, ZIP, Office, and OpenDocument files. The mobile app can unlock ZIP attachments, and Android can unlock PDFs. Ebooks protected by DRM need a compatible reader.

## Images and videos in messages

Select an image or video attachment or link to preview it. Playback support depends on your browser or device.

- **Web and desktop**: Right-click media to save it or copy its path or URL. To copy a still image, pause the video on the frame you want, right-click it, and choose **Copy video frame**. Some video hosts block frame copying.
- **Desktop**: Right-click media or any file link and choose **Copy file** to paste the file itself into Finder, Explorer, or another app. Supaterm downloads a file from a remote environment first. On Linux with Wayland, return to Supaterm if you switched away during the download; the copy finishes then.
- **Mobile**: Long-press a thumbnail and choose **Save or share**. To copy a still image, pause the inline video and choose **Copy video frame** from the **…** menu below it, or use **File actions** in the file viewer. On iOS, exit the full-screen player first.

File links point to the file on the environment's machine, so moving or deleting the original breaks the preview. Save a copy if you need to keep it.

## Files outside the workspace

Following an agent's file link to a file outside the workspace opens it read-only. External HTML files cannot load neighboring scripts, styles, or images.

## HTML and PDF files in the file viewer

On web and desktop, HTML and PDF files open rendered. HTML previews cannot access your Supaterm session; switch to source view to read the markup, and line-specific links open source automatically. On mobile, PDFs open in the native iOS viewer or an installed Android viewer.
