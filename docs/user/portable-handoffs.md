# Context in portable handoffs

When you switch providers mid-thread, continue after a portable restart, or fork a thread the provider cannot resume natively, Supaterm transfers a budgeted selection of conversation history to the new provider session.

## What transfers

- Short conversations transfer intact.
- Longer conversations prioritize the original request, recent user and assistant turns (including partial work from failed or interrupted turns), and key activity such as command outcomes. Selected messages keep their full text, order, and role.
- Line comments, page annotations, picked elements, and terminal excerpts transfer with the message they were attached to, ahead of older tool activity. Your comments come first; the captured diffs, terminal output, HTML, and styles follow and may be shortened.
- Your new prompt is never shortened to make history fit.
- Codex receives historical messages directly when its installed version supports it. Other providers receive the same selection as attributed conversation context.
- Reasoning traces, raw tool-call state, and attachments are not copied.
- Omitted history is referenced, so the agent can retrieve saved messages on demand with Supaterm's thread-reading tool. A handoff is a selection, not an agent-written summary, so repeat any critical constraint in your next message if you want to be sure.

## Context limits and configuration

If the target session doesn't have enough context room, Supaterm automatically starts a fresh provider session with a bounded history selection and sends your request. You don't need to compact manually. If your request and attachments alone exceed the model's window, shorten the message or choose a larger-context model.

- **History budget**: Server operators can set `SUPATERM_CONTEXT_HANDOFF_TOKEN_CAP` (default `16000`, clamped to `1024`–`64000`) to adjust the initial history allowance. It is an upper bound, not a context-window guarantee. Imported history has a separate 64,000-byte ceiling.
- **Fallback estimates**: When a model doesn't report its capacity, Supaterm assumes a 128,000-token window, reserves at least 16,000 tokens (or a quarter of the window) for instructions, tools, and work, and conservatively estimates 1 token per UTF-8 byte, 8,192 tokens per image, and 4,096 tokens per other attachment. The provider may still reject an input these estimates allowed.
- **Background work**: Running background work stays intact during recovery. Let it finish or stop it before retrying a handoff.
