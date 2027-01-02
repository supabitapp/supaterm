import { useState } from "react";

import { MermaidDiagram } from "../chat/MermaidDiagram";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { selectRenderedContentOnSelectAll } from "./fileSurfaceChrome";
import { useGT } from "gt-react";

export default function MermaidViewer(props: { readonly text: string }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <div
      tabIndex={-1}
      aria-keyshortcuts="Space Shift+Space"
      className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto p-6 outline-none [&_*]:animate-none!"
      onKeyDown={selectRenderedContentOnSelectAll}
    >
      <MermaidDiagram source={props.text} onExpand={setExpanded} />
      {expanded ? (
        <ExpandedImageDialog
          preview={{ images: [{ src: expanded, name: gt`Mermaid diagram` }], index: 0 }}
          onClose={() => setExpanded(null)}
        />
      ) : null}
    </div>
  );
}
