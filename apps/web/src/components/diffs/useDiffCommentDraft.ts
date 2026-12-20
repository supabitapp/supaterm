import { createContext, use, useLayoutEffect, useState } from "react";

import type { ReviewCommentContext } from "~/reviewCommentContext";

interface DiffCommentDraft {
  fileKey: string;
  filePath: string;
  previousFilePath: string;
  fileVersion: number;
  comment: ReviewCommentContext;
}

export function createDiffCommentSession() {
  let pending: { key: string; draft: DiffCommentDraft; text: string } | null = null;
  return {
    readDraft: (key: string) => (pending?.key === key ? pending.draft : null),
    saveDraft(key: string, draft: DiffCommentDraft | null) {
      const text = pending && pending.draft.comment.id === draft?.comment.id ? pending.text : "";
      pending = draft ? { key, draft, text } : null;
    },
    readText: (id: string) => (pending?.draft.comment.id === id ? pending.text : ""),
    setText(id: string, text: string) {
      if (pending?.draft.comment.id === id) pending.text = text;
    },
  };
}

export type DiffCommentSession = ReturnType<typeof createDiffCommentSession>;
export const DiffCommentSessionContext = createContext<DiffCommentSession | null>(null);

export function useDiffCommentDraft(key: string) {
  const pane = use(DiffCommentSessionContext);
  const [session] = useState(() => pane ?? createDiffCommentSession());
  const [draft, setDraft] = useState(() => session.readDraft(key));
  const [restoredId] = useState(draft?.comment.id);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- keep the pending annotation in its pane when the diff moves between the sheet and inline panel
  useLayoutEffect(() => session.saveDraft(key, draft), [session, key, draft]);
  return { draft, setDraft, session, restoredId };
}
