# Messages and context

Use the composer to send prompts, attach files, reference threads or pull requests, invoke skills, and steer or queue follow-ups.

In the mobile app, the side chats, notices, suggested prompt, and tabs around the composer step aside once you scroll back a little through a conversation. In a phone-width browser window, the side chats do. The composer stays, and nothing hides while a side chat or subagent waits for you. Tap the conversation or return to the bottom to bring everything back.

## Limits and large pastes

- **Message length**: Up to 120,000 characters.
- **Large pastes**: Pasting 32 KiB or more of text (or any paste that would exceed the message limit) turns it into a text-file attachment. Use `Cmd+Shift+V` (Apple) or `Ctrl+Shift+V` (elsewhere) to paste inline instead, which also skips [secret detection](./secrets.md).
- **Tables in replies**: On web and desktop, open a table's copy menu and choose **Copy as PNG** or **Copy for chat apps**.

## Formatting

The composer renders Markdown as you type, and the agent receives exactly what you typed. Turn this off in **Settings → Chat → Rich text composer**.

- Lines starting with `- `, `1. `, `- [ ] `, `> `, `# `, or `---` become lists, task lists, quotes, headings, and rules. ` ``` ` followed by Enter opens a code block.
- In lists and quotes, `Shift+Enter` continues (or moves out a level on an empty line), and `Tab` / `Shift+Tab` nests or un-nests the item.
- In code blocks, `Enter` keeps indentation, `Tab` / `Shift+Tab` indents the selected lines, and a closing ` ``` ` plus Enter (or two blank lines) leaves the block. Choose the language in the block's corner.

## Attach files

Attach up to **100 files** per message:

- **Images**: Up to 10 MiB each, 80 MiB total per message. HEIC/HEIF photos are converted to JPEG. To keep the original dimensions when the file fits, turn off **Resize image attachments** in **Settings → Chat** on this device.
- **WAV audio** goes directly to Codex models that accept audio, up to 50 MiB in total. Other models receive the file path.
- **Other files (including videos)**: Up to 50 MiB each, subject to the environment's limit. On web and desktop, you can attach files up to 2 GiB each on this computer or over a direct LAN or Tailscale connection. Video attachments pass a file path. Only [Antigravity](./providers-antigravity.md#skills-and-attachments) sends supported videos natively to Gemini models.

Files upload to the environment's machine as soon as you attach them. Wait for uploads to finish before you send or reload. Provider and model limits still apply, including images already in the conversation.

- **Web and desktop**: Drag, paste, or pick files. To mark up an image, open its preview and choose **Draw on image**.
- **Mobile**: Choose **Take photo** to capture an image in the composer. You can also pick files, share into Supaterm from another app's share sheet, or drag images in Android split screen.

In the desktop app, when the thread's environment runs on this computer, drag a folder onto the composer or choose **Folder…** from the attach button to add its path. Nothing is uploaded.

## Send while the agent is working

Choose your default in **Settings → Chat → Follow-up behavior** (per client, also on mobile):

- **Queue**: Holds the message on the server for a later turn. You can edit or remove it before it sends. Use **Move up** or **Move down** to change the order of queued messages.
- **Steer**: Injects the message into the running turn when the agent supports it. Agents that read steers between steps may finish a command first.

Shortcuts while a turn is running:

- **Opposite action**: `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux). If your **Send shortcut** already requires `Cmd/Ctrl+Enter`, add `Shift`. On mobile, long-press the send button, or use `Cmd+Return` (`Ctrl+Return` on Android) on a hardware keyboard.
- **Send oldest queued message now**: `Ctrl+Enter` outside the terminal and other text inputs (in the composer, while typing on macOS or when empty on Windows/Linux), or `Cmd+Shift+Enter` (macOS) / `Ctrl+Shift+Enter` (Windows/Linux) from anywhere outside the terminal. Your draft stays intact. Remap `thread.steerQueuedMessage` in **Settings → Keybindings**.
- **Edit most recently queued message**: `ArrowUp` in an empty composer, or `Option+Up` (macOS) / `Alt+Up` (Windows/Linux) at the start of a non-empty one (`thread.editQueuedMessage`).

Slash commands such as `/compact` or `/context` wait for the current turn to finish rather than steering into it. [Goal](#goals) commands are the exception. Skills steer into it, except Claude skills set to `disable-model-invocation`, which wait.

## Queue messages offline

Web, desktop, and mobile save sent messages locally until the environment accepts them. Queue messages in an existing thread, or start a task in a project you have already opened. They survive app restarts and send after reconnecting. Approvals and question answers need a live connection.

- Messages sent into a task that hasn't started yet follow it once it starts, and are removed if you cancel or delete the task.
- Edit or cancel a pending message before delivery starts.
- When an offline worktree task's base branch is unavailable, Supaterm uses the repository's default branch after reconnecting. An explicit branch choice stays selected.

## Custom models and defaults

On mobile, tap the model name to search or filter by provider, and star a model to keep it at the top. Tap the reasoning level beside the model to change it. For other provider options and permissions, choose **Options → Thread settings**.

- **New thread model**: New threads use the project's default model, or the environment's if the project has none or its provider is turned off. Set either in **Settings → Threads** on web or desktop. With no default set, Supaterm reuses the current thread's model or your last pick.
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

Select a passage in an assistant response or a [page the agent published](./html-renders.md) and choose **Quote**. Add a comment if you want to explain what to change. **Save** keeps the quote in your draft so you can add more, and **Send** sends the message right away. Your message shows a short excerpt followed by your comment.

Select the excerpt to read the full quote or return to the source, and edit your comment while the quote is in your draft. If the source changes, the saved quote stays readable.

## Reply to an assistant response

On web and desktop, hover an assistant response and choose **Reply**. Close the **Replying to** bar to cancel. The agent can read the whole response, so replying to a long one costs no more than a short one. Mobile shows replies but cannot start one.

## Recall a sent prompt

On web and desktop, press `ArrowUp` in an empty composer to recall earlier prompts and `ArrowDown` to move forward. Recall restores the text with its thread, machine, and model mentions, but not attachments. While messages are queued, `ArrowUp` edits the newest [queued message](#queued-messages) instead.

## Suggested next prompt

After a turn completes, the empty composer can suggest your next message, for providers that support it. On web and desktop, press `Tab` or `ArrowRight` to accept it or `Escape` to dismiss it. On mobile, tap **Send** beside the suggestion to send it as is, or tap its text to edit it first. With the keyboard open, press space in the empty composer to accept it. Suggestions are never sent automatically.

- Suggestions are on by default. Turn them off in **Settings → Threads → Suggest next prompt** (**Next prompt suggestions** on mobile). Each environment keeps its own setting.
- Suggestions use a little of your plan and never run tools. Codex makes one small extra request after each completed reply. Claude skips the start of a thread.
- None appears after an error or in a delegated thread.

## Edit an earlier prompt

On web and desktop, select **Edit from here** under a sent message to rewind the conversation to before that message and return it, with its attachments, to the composer:

- **Revert and keep changes**: Rewinds the conversation only.
- **Revert files too** (**Revert repositories too** in a [multi-repo project](./multi-repo-projects.md)): Also restores workspace files to the checkpoint before that message, **discarding your own later edits**. Only offered for worktree threads, and refused when another thread or agent session uses that directory, a folder inside it, or a folder containing it.

Rewinding removes later messages from the active thread and provider history (requires provider rewind support), but cannot undo external actions or separate provider memory.

## Prompt stash

On web and desktop, press `Cmd+S` (macOS) or `Ctrl+S` (Windows/Linux) to stash the current draft after its uploads finish. Press it in an empty composer to restore the stash, or open the stash menu if you have several. While editing a [queued message](#queued-messages), the shortcut moves it from the queue into the stash.

- **Send all** (press twice) in the stash menu sends each stash as its own queued message, oldest first.
- Delete a stash by pressing its **X** twice.
- Holds up to 100 prompts on this device. Stashes are never deleted automatically.
- Restore stashes with uploaded files in their original environment. Uploads expire after 24 hours; use **Attach again** if needed.

## Voice input

Dictate into the composer with the microphone button or `Ctrl+M` (web and desktop), or press Send while recording to queue the recording as a voice message. Audio stays on-device or goes only to an environment or provider you choose in **Settings → Voice**. See [Voice input](./voice-input.md) for setup, voice messages, mobile dictation, and microphone priority.

## Queued messages

Queued messages appear at the end of the thread (web and desktop) or above the composer (mobile). From a queued message you can:

- **Send now**: Sends it immediately, into the running turn if there is one (a slash command moves to the front of the queue instead).
- **Edit**: Opens the message and its attachments in the composer without losing your existing draft. Save with the checkmark, or press `Escape` to leave it unchanged.
- **Remove**: Discards the queued message (press its **X** twice on web and desktop).

Queued messages pause in order when you stop the agent, the server restarts, or you choose **Edit from here** on a turn that hit a usage limit. Press **Resume** in an empty composer, or send a new message, to continue. Claude, Codex, Grok Build, and OpenCode continue natively without a new prompt; other providers receive "Continue where you left off."

An agent that doesn't respond to **Stop**, for example because the machine is out of memory, shows **Agent not responding to Stop** with a **Force stop** button that ends the turn and kills its processes.

When a turn ends with commands, monitors, or subagents still running, a line at the end of the thread shows what's running. **Stop** ends it; select a command to watch its live output or a subagent to open it.

If a restart interrupts `/compact` and [**Continue threads after restarts**](./updating.md#continue-threads-after-restarts) is on, Supaterm retries the compaction. Once it succeeds, messages that were waiting for it send in order. Messages you had already paused stay paused.

## Commands and skills

Type `/` at the start of a message for commands, or `$` anywhere for skills from the selected environment and provider. Later in a message, `/` suggests skills and [`/secret`](./secrets.md#add-a-secret-to-a-message), so paths like `/tmp` stay as typed unless you pick a suggestion.

Type `:skill-name` to use the same skill picker as a text expander on web, desktop, or mobile. Choosing a local skill inserts its instructions into your draft, where you can edit them before sending. Remote-only skills still use `$`.

- Skills also appear in the `/` menu unless you turn off **Settings → Chat → Show skills in slash menu**.
- `/compact` reduces context usage when the provider supports it. Web and desktop also offer compaction from the context meter. To prepare a shorter context while the agent works, turn on **Background compaction** in **Settings → Labs** for the environment. Claude and Pi may use extra tokens. Codex requires remote compaction v2. For automatic idle compaction on Claude, see [compact long conversations](./providers-claude.md#compact-long-conversations).
- `/clear` starts a fresh provider session in the same thread. Earlier messages and diffs stay visible above a **New session** divider.
- `/captain` makes the thread a [captain](./subagents.md#captains-beta), which runs other threads for you, once you turn on **Captains**. Text after the command is sent as your first request.
- `/fork` forks the thread from its latest finished turn and opens the fork, like **Fork thread** in the thread details or command palette.
- Codex picks up [MCP server changes](./tools.md#mcp-servers) from **Settings → Tools** on your next message once background work finishes. If a change to skills, plugins, or MCP servers hasn’t taken effect, run **Restart agent session** from the command palette.
- `/supaterm-commitee` and `/supaterm-advisor` ask other agents for a plan or a second opinion once you turn on [Committee and advisor](./subagents.md#committee-and-advisor).

## Goals

With Codex, Claude, Grok Build, and OpenCode 2.2.5+, send `/goal <criteria>` (for example, `/goal all tests in packages/api pass`) so the agent keeps working across turns until the goal is met.

- `/goal` shows the current goal; `/goal clear` removes it.
- Codex, Grok Build, and OpenCode support `/goal pause` and `/goal resume` (stopping pauses the goal).
- On Claude, stopping ends the current turn but keeps the goal active for your next message.
- Sending a new goal or `/goal resume` while working interrupts the current turn unless queued; `/goal clear` and `/goal pause` interrupt only when the agent is actively working on the goal.

## Context in your message

On web and desktop, drag a file from an answer or the file tree, a thread, a side chat, a subagent, a pull request, an issue, or a web link onto the conversation or composer. The reference lands at your cursor in that pane’s draft. For a thread from the sidebar, drop it in the middle of the conversation. The edges [split the chat](./thread-sidebar.md#open-threads-side-by-side), and the header opens the thread in that pane.

You can also choose **Add to message** from the item’s menu. On mobile, touch and hold a link or side chat to open its menu.

Attached context appears as inline chips. Select a chip to inspect or open its source. Copy/paste and the [prompt stash](#prompt-stash) carry chips across drafts. A dashed outline means the context is no longer available.

- **Pull requests (`#`)**: On web and desktop, type `#` to browse recent PRs in the current repository (linked PRs appear first), type digits to match by number, or type a word to search by text. You can also drag a PR from the thread's linked pull requests panel.
- **Threads (`@`)**: Type `@` and part of a thread title to reference a thread on the same server or a linked machine. On web and desktop you can also drag threads from the sidebar, or paste a thread copied with **Copy thread**. The agent reads the thread on demand. Dropping a thread from an unlinked environment attaches a transcript file instead.
- **Machines (`@`)**: Type `@` and part of a machine's name so a prompt like "run the suite on @vps" works there once the machine is [linked](./remote-access.md#link-another-environment).
- **Projects (`@`)**: Type `@` and part of a project name to insert its folder path, even outside the current workspace. The thread keeps its own workspace, and the agent's file access permissions still apply.
- **Files (`@`)**: Type `@` and part of a path to reference a file or folder in the workspace.
- **Models (`@`)**: Type `@` and part of a model or provider name (for example `@opus` or `@claude:opus`) to name a model in your prompt, such as for delegation, without changing the thread's model.
- **Files you attached**: Deleting a file's last chip removes the file.

## Attached files

Select a file chip to preview code, Markdown, HTML, tables, audio, or ZIP folders. Select **Load anyway** when a file exceeds the preview limit. On mobile, documents open in the file screen with **Copy contents**, **Save or share**, and **Open in file viewer**.

When a preview asks for a file password, enter it and select **Unlock**. Supaterm uses the password on your device. Web and desktop can unlock supported PDF, ZIP, Office, and OpenDocument files. The mobile app can unlock ZIP attachments, and Android can unlock PDFs. Ebooks protected by DRM need a compatible reader.

## Images and videos in messages

Select an image or video attachment or link to preview it. Playback support depends on your browser or device.

- **Web and desktop**: Right-click media to save it or copy its path or URL. To copy a still image, pause the video on the frame you want, right-click it, and choose **Copy video frame**. Some video hosts block frame copying.
- **Desktop**: Right-click media or any file link and choose **Copy file** to paste the file itself into Finder, Explorer, or another app. On Linux with Wayland, stay in Supaterm until a remote file finishes downloading.
- **Mobile**: Long-press a thumbnail and choose **Save or share**. To copy a still image, pause the inline video and choose **Copy video frame** from the **…** menu below it, or use **File actions** in the file viewer. On iOS, exit the full-screen player first.

File links point to the file on the environment's machine, so moving or deleting the original breaks the preview. Save a copy if you need to keep it.

## Files outside the workspace

A file link to a file outside the workspace opens it read-only. External HTML files cannot load neighboring scripts, styles, or images.

## HTML and PDF files in the file viewer

On web and desktop, HTML and PDF files open rendered. HTML previews cannot access your Supaterm session; switch to source view to read the markup, and line-specific links open source automatically. On mobile, PDFs open in the native iOS viewer or an installed Android viewer.
