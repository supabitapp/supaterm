import type { VoiceDraftSnapshot } from "@supaterm/client-runtime/voice-input";

// The outbox imports this file. Importing it from voiceInputSession would load the toast UI, which
// imports the outbox again.
export type DraftInput = {
  readonly text: string;
  readonly selection: { readonly start: number; readonly end: number };
  readonly appendBoundary?: VoiceDraftSnapshot["appendBoundary"];
};

/** The text around the caret, which is all that transcript cleanup needs of a draft. */
export function cleanupContext({ text, selection }: DraftInput): DraftInput {
  const limit = 1_024;
  const start = Math.max(0, Math.min(selection.start, text.length));
  const end = Math.max(start, Math.min(selection.end, text.length));
  const before = text.slice(Math.max(0, start - limit), start);
  const selected = text.slice(start, Math.min(end, start + limit));
  return {
    text: before + selected + text.slice(end, end + limit),
    selection: { start: before.length, end: before.length + selected.length },
  };
}
