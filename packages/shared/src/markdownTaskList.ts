import type { ListItem, Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

// Callers pass the start of an item remark-gfm parsed as a task, so this only locates the marker:
// after the bullet, or on the next line (past any blockquote prefix) when the bullet stands alone.
const taskMarker =
  /[ \t]*(?:[-+*]|\d+[.)])(?:[ \t]+|[ \t]*(?:\r\n?|\n)(?:[ \t]*>)*[ \t]*)\[[ xX]\]/y;

/** Offset of the `[ ]` marker of the task list item starting at `listItemStart`. */
export function taskListMarkerOffset(markdown: string, listItemStart: number): number | null {
  taskMarker.lastIndex = listItemStart;
  return taskMarker.exec(markdown) ? taskMarker.lastIndex - 3 : null;
}

export function setMarkdownTaskChecked(
  markdown: string,
  markerOffset: number,
  checked: boolean,
): string {
  if (
    markerOffset < 0 ||
    markdown[markerOffset] !== "[" ||
    !/[ xX]/.test(markdown[markerOffset + 1] ?? "") ||
    markdown[markerOffset + 2] !== "]"
  ) {
    return markdown;
  }

  return `${markdown.slice(0, markerOffset + 1)}${checked ? "x" : " "}${markdown.slice(markerOffset + 2)}`;
}

/** Hard breaks as U+2028, as iOS draws them; soft breaks stay "\n". */
function plainText(node: Nodes): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value;
  if (node.type === "break" || (node.type === "html" && /^<\/?br[\s/>]/i.test(node.value))) {
    return "\u2028";
  }
  return "children" in node ? node.children.map(plainText).join("") : "";
}

const lettersAndDigits = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");

/** iOS sends the first paragraph whole. Android cuts it at a hard break, or any break with hard breaks on. */
function renderedTexts(item: ListItem): string[] {
  const first = item.children[0];
  const text = first?.type === "paragraph" ? plainText(first) : "";
  return [text, text.replace(/\u2028[^]*$/, ""), text.replace(/[\u2028\n][^]*$/, "")].map(
    lettersAndDigits,
  );
}

/**
 * Marker offset of the task at the native renderer's document-wide task index, or null unless its
 * text and pre-tap state match the tap.
 */
export function markdownTaskMarkerOffset(
  markdown: string,
  index: number,
  renderedText: string,
  checked: boolean,
): number | null {
  // Native attachments replace their labels, so the remaining text could name another task.
  if (renderedText.includes("\uFFFC")) return null;
  const tasks: Array<{ readonly item: ListItem; readonly offset: number }> = [];
  const collect = (node: Nodes) => {
    if (node.type === "listItem") {
      const first = node.children[0];
      const emptyTask =
        first?.type === "paragraph" &&
        /^\[[ xX]\][ \t]*$/.test(
          markdown.slice(first.position?.start.offset, first.position?.end.offset),
        );
      // Native enrmrkd only recognizes task markers on the same line as their list bullet.
      const start = node.position?.start.offset;
      const offset = start === undefined ? null : taskListMarkerOffset(markdown, start);
      if (
        (typeof node.checked === "boolean" || emptyTask) &&
        start !== undefined &&
        offset !== null &&
        !/[\r\n]/.test(markdown.slice(start, offset))
      ) {
        tasks.push({ item: node, offset });
      }
    }
    if ("children" in node) node.children.forEach(collect);
  };
  collect(parser.parse(markdown));
  const task = tasks[index];
  return task?.item.checked === !checked &&
    renderedTexts(task.item).includes(lettersAndDigits(renderedText))
    ? task.offset
    : null;
}
