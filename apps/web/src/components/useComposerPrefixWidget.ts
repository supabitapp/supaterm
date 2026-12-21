import { Selection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useOwnerWindow } from "~/lib/ownerWindow";

export function useComposerPrefixWidget(prefix: ReactNode) {
  const owner = useOwnerWindow();
  const [host] = useState(() => owner.document.createElement("span"));
  const visible = Boolean(prefix);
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
