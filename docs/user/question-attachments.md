# Files in question answers

When an agent asks a question that accepts a custom answer, you can attach files or paste images with your answer, or send them on their own.

- **Web and desktop**: Click **Attach files** or paste an image into the answer field.
- **Mobile**: Tap the attachment button to choose photos or files.

You can send a file by itself, with a selected option, or with a typed answer.

## Behavior and limits

- **Limits**: Up to 100 files across one set of answers, with the same per-file and total image size limits as the [composer](./composer.md#attach-files).
- **Per-question drafts**: Each question keeps its own attachments while you move between questions, separate from your main composer draft. Wait for uploads to finish before submitting, and retry or remove any failed upload. A failed response keeps the draft so you can try again.
- **How the agent sees them**: Files upload to the environment running the thread, including remote environments. The agent receives the saved file paths with your answer and can open them with its tools.
- **Availability**: Only questions that accept custom text offer attachments, not fixed-choice-only questions. Older servers need updating before the option appears.
- **Cleanup**: Submitted attachments stay in the thread history. Reverting the thread removes attachments from discarded answers, and deleting the thread cleans them up like other attachments.
