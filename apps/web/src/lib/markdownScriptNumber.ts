import type { Nodes } from "mdast";
import { scriptNumber } from "@supaterm/shared/markdownClipboard";

export function markdownScriptNumber(children: ReadonlyArray<Nodes>, index: number) {
  const child = children[index];
  if (child?.type !== "html") return null;
  const tag = /^<(sup|sub)>$/i.exec(child.value)?.[1]?.toLowerCase();
  const value = children[index + 1];
  const close = children[index + 2];
  if (
    !tag ||
    value?.type !== "text" ||
    close?.type !== "html" ||
    close.value.toLowerCase() !== `</${tag}>`
  )
    return null;
  return scriptNumber(tag, value.value);
}
