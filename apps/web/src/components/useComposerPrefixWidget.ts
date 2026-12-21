import { Selection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useOwnerWindow } from "~/lib/ownerWindow";

export function useComposerPrefixWidget(prefix: ReactNode) {
  const owner = useOwnerWindow();
  const [host] = useState(() => owner.document.createElement("span"));
  const visible = Boolean(prefix);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the browser can move the caret before the widget without changing the editor position
  useEffect(() => {
    if (!visible) return;
    const doc = host.ownerDocument;
    const keepCaretAfterPrefix = () => {
      const selection = doc.getSelection();
      if (
        !selection?.isCollapsed ||
        selection.anchorNode?.childNodes[selection.anchorOffset] !== host
      )
        return;
      selection.collapse(selection.anchorNode, selection.anchorOffset + 1);
    };
    doc.addEventListener("selectionchange", keepCaretAfterPrefix);
    return () => doc.removeEventListener("selectionchange", keepCaretAfterPrefix);
  }, [host, visible]);

  const decorations = ({ doc }: EditorState) => {
    if (!visible) return DecorationSet.empty;
    return DecorationSet.create(doc, [
      Decoration.widget(Selection.atStart(doc).from, host, {
        key: "composer-prefix",
        side: -1,
        stopEvent: () => true,
      }),
    ]);
  };
  return { decorations, portal: visible ? createPortal(prefix, host) : null };
}
