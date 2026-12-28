import { Italic, starInputRegex, starPasteRegex } from "@tiptap/extension-italic";
import {
  joinBackward,
  joinForward,
  joinTextblockBackward,
  joinTextblockForward,
} from "@tiptap/pm/commands";
import {
  Fragment,
  type MarkType,
  type Node as ProseMirrorNode,
  type ResolvedPos,
} from "@tiptap/pm/model";
import { Bold, starInputRegex as boldStarInputRegex } from "@tiptap/extension-bold";
import { Code } from "@tiptap/extension-code";
import { Blockquote } from "@tiptap/extension-blockquote";
import { CodeBlock } from "@tiptap/extension-code-block";
import { Heading } from "@tiptap/extension-heading";
import { HorizontalRule } from "@tiptap/extension-horizontal-rule";
import {
  type AnyConfig,
  combineTransactionSteps,
  getChangedRanges,
  getExtensionField,
  getSchemaTypeByName,
  type Command,
  type Editor,
  InputRule,
  markInputRule,
  markPasteRule,
  mergeAttributes,
} from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { BulletList, ListItem, OrderedList } from "@tiptap/extension-list";
import { Strike, inputRegex as strikeInputRegex } from "@tiptap/extension-strike";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import {
  type EditorState,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { canJoin, findWrapping, ReplaceStep } from "@tiptap/pm/transform";
import { Check, iconSvgElements, ICON_SVG_ROOT_ATTRIBUTES } from "@supaterm/icons/nodes";
import {
  contentColumn,
  indentWidth,
  nextOrderedMarkerText,
} from "@supaterm/client-runtime/composer-editor/list-continuation";
import { MARKDOWN_SOURCE_MARK } from "@supaterm/client-runtime/composer-editor/rich-text";
import {
  buildTiptapContent,
  LIST_NODE_NAMES,
  trackDiffHunk,
  parseListPrefix,
} from "@supaterm/client-runtime/composer-editor/rich-text-doc";
import { serializeEditorDoc } from "@supaterm/client-runtime/composer-editor/rich-text-map";
import { changeKindOf } from "@supaterm/client-runtime/composer-editor/undo-grouping";

/**
 * Tiptap's code mark excludes every other mark, which rejects the `bold+code`
 * spans markdown like `**\`x\`**` parses into and drops the whole insert.
 * Code nests inside emphasis here, so it only excludes itself like the rest.
 */
type CodePair = { from: number; to: number };

const codePairKey = new PluginKey<CodePair[]>("typedBacktickPairs");

// Input rules only see text before the caret, so filling an already typed
// pair needs a separate exit handler. Only typed pairs opt into that handler.
function codePairCaretPlugin(type: MarkType) {
  return new Plugin<CodePair[]>({
    key: codePairKey,
    state: {
      init: () => [],
      apply(tr, pairs) {
        const mapped = pairs.flatMap((pair) => {
          const from = tr.mapping.mapResult(pair.from, 1);
          const to = tr.mapping.mapResult(pair.to, -1);
          return from.deleted || to.deleted ? [] : [{ from: from.pos, to: to.pos }];
        });
        const typed = (tr.getMeta(codePairKey) as CodePair | undefined) ?? composedCodePair(tr);
        return typed ? [...mapped, typed] : mapped;
      },
    },
    props: {
      handleTextInput(view, from, to, text, insert) {
        if (view.composing || from !== to || text !== "`") return false;
        const $from = view.state.doc.resolve(from);
        if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
        if (touchesMarkdownSource(view.state, from, to)) return false;
        const before = $from.nodeBefore?.text ?? "";
        if (closesBacktickPair($from)) {
          view.dispatch(insert().setMeta(codePairKey, { from: from - 1, to: from + 1 }));
          return true;
        }
        if (before.endsWith("`")) return false;

        // The opening tick can be typed after the closing one. Input rules
        // cannot recognize that pair because they only read before the caret.
        const after = $from.parent.textBetween(
          $from.parentOffset,
          $from.parent.content.size,
          "\n",
          "\n",
        );
        const match = /^([^`\n]+)`(?!`)/.exec(after);
        if (!match) return false;
        const end = from + match[1]!.length;
        let plain = true;
        view.state.doc.nodesBetween(from, end + 1, (node) => {
          if (node.isInline && (!node.isText || node.marks.length > 0)) plain = false;
        });
        if (!plain) return false;
        const tr = insert()
          .delete(end + 1, end + 2)
          .delete(from, from + 1);
        tr.addMark(from, end, type.create());
        tr.setSelection(TextSelection.create(tr.doc, from));
        tr.addStoredMark(type.create());
        view.dispatch(tr);
        return true;
      },
    },
    appendTransaction(transactions, oldState, state) {
      if (!state.selection.empty || oldState.selection.from === state.selection.from) return null;
      if (transactions.some((tr) => tr.docChanged)) return null;
      const pair = codePairKey.getState(state)?.find(({ to }) => to === state.selection.from);
      if (!pair) return null;
      const $start = state.doc.resolve(pair.from);
      const $end = state.selection.$from;
      if (!$start.sameParent($end) || $start.parent.type.spec.code) return null;
      if (
        $start.nodeBefore?.text?.endsWith("`") ||
        $end.nodeAfter?.text?.startsWith("`") ||
        !/^`[^`]+`$/.test(state.doc.textBetween(pair.from, pair.to))
      ) {
        return null;
      }
      let plain = true;
      state.doc.nodesBetween(pair.from, pair.to, (node) => {
        if (node.isInline && (!node.isText || node.marks.length > 0)) plain = false;
      });
      if (!plain) return null;
      const tr = state.tr.delete(pair.to - 1, pair.to).delete(pair.from, pair.from + 1);
      tr.addMark(pair.from, pair.to - 2, type.create());
      tr.setSelection(TextSelection.create(tr.doc, pair.to - 2));
      tr.removeStoredMark(type);
      return tr;
    },
  });
}

/**
 * Whether a backtick typed at `$pos` would complete an empty `` pair. The
 * backtick before `$pos` only opens one when earlier backticks are all paired.
 */
function closesBacktickPair($pos: ResolvedPos): boolean {
  return (
    $pos.parent.isTextblock &&
    !$pos.parent.type.spec.code &&
    /(^|[^`])`$/.test($pos.nodeBefore?.text ?? "") &&
    literalBackticksBefore($pos) % 2 === 1
  );
}

/**
 * Layouts where backtick is a dead key type it through composition, and the
 * pair handler above skips composing input. Read the pair
 * from the composed insert instead; dispatching mid-composition would break it.
 */
function composedCodePair(tr: Transaction): CodePair | undefined {
  if (tr.getMeta("composition") === undefined || tr.steps.length !== 1) {
    return undefined;
  }

  const step = tr.steps[0];
  if (!(step instanceof ReplaceStep) || step.from !== step.to || step.slice.size !== 1) {
    return undefined;
  }

  if (step.slice.content.firstChild?.text !== "`") {
    return undefined;
  }

  if (!closesBacktickPair(tr.before.resolve(step.from))) {
    return undefined;
  }

  return { from: step.from - 1, to: step.from + 1 };
}

export const ComposerCodeExtension = Code.extend({
  excludes: "code",
  // The forward arrow leaves code through the caret stops at styled edges, so
  // the stock exit (inserting a space at the end of a line) is not needed.
  exitable: false,
  // Code reads left to right inside an Arabic or Hebrew line, and the isolate
  // keeps its punctuation from trading places with the text around it.
  addOptions() {
    return { ...this.parent!(), HTMLAttributes: { dir: "ltr" } };
  },
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), codePairCaretPlugin(this.type)];
  },
  // Tiptap's rule reads back from the caret, so after a literal `enabled` the
  // next typed backtick would reuse its closing backtick and wrap ` and ` in
  // code. Backticks pair left to right, so skip an opener that closes a pair.
  addInputRules() {
    return (this.parent?.() ?? []).map(
      (rule) =>
        new InputRule({
          find: rule.find,
          undoable: false,
          handler: (props) => {
            if (
              literalBackticksBefore(props.state.doc.resolve(props.range.from)) % 2 === 1 ||
              touchesMarkdownSource(props.state, props.range.from, props.range.to)
            ) {
              return null;
            }

            return rule.handler(props);
          },
        }),
    );
  },
});

/** Counts backticks typed as plain text before `$pos` in its textblock; code text never pairs. */
function literalBackticksBefore($pos: ResolvedPos): number {
  let count = 0;
  $pos.parent.forEach((node, offset) => {
    if (offset >= $pos.parentOffset) return;
    if (!node.isText) {
      count = 0;
      return;
    }
    if (node.marks.some((mark) => mark.type.spec.code)) return;

    const text = node.text!.slice(0, $pos.parentOffset - offset);
    count += [...text.matchAll(/(?<!`)`(?!`)/g)].length;
  });
  return count;
}

/**
 * Whether `from`-`to`, or the caret at `from`, is in shown Markdown source.
 * Typed delimiters there stay text until the caret leaves and the source is parsed.
 */
function touchesMarkdownSource(state: EditorState, from: number, to: number): boolean {
  const type = state.schema.marks[MARKDOWN_SOURCE_MARK];
  if (!type) return false;
  if (from < to) return state.doc.rangeHasMark(from, to, type);
  const $pos = state.doc.resolve(from);
  return [$pos.nodeBefore, $pos.nodeAfter].some((node) => node && type.isInSet(node.marks));
}

// Code permits nested emphasis, so Tiptap's exclusion check cannot protect literal delimiters.
function markInputRuleOutsideCode(find: RegExp, type: MarkType) {
  const rule = markInputRule({ find, type });
  return new InputRule({
    find,
    // The closing marker stays visible as Markdown source, so Backspace deletes it.
    undoable: false,
    handler: (props) => {
      const { state, range, match } = props;
      const code = state.schema.marks.code;
      const content = match[match.length - 1] ?? "";
      const textStart = range.from + match[0].indexOf(content);
      const textEnd = textStart + content.length;
      if (touchesMarkdownSource(state, range.from, range.to)) return null;
      if (/^\s|\s$/.test(content)) return null;
      if (
        code &&
        (state.doc.rangeHasMark(range.from + match[0].search(/\S/), textStart, code) ||
          state.doc.rangeHasMark(textEnd, state.selection.from, code))
      ) {
        return null;
      }
      return rule.handler(props);
    },
  });
}

const SURROUND_MARKS: Record<string, string> = { "`": "code", "*": "italic", _: "italic" };

export function surroundSelectionWithMark(
  state: EditorState,
  from: number,
  to: number,
  marker: string,
) {
  const markType = state.schema.marks[SURROUND_MARKS[marker] ?? ""];
  if (!markType || touchesMarkdownSource(state, from, to)) return null;
  const $from = state.doc.resolve(from);
  if (!$from.sameParent(state.doc.resolve(to)) || !$from.parent.type.allowsMarkType(markType)) {
    return null;
  }
  // Inline markdown cannot span lines, so keep literal wrapping across hard breaks.
  let crossesLine = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (node.type.name === "hardBreak") crossesLine = true;
    return !crossesLine;
  });
  if (crossesLine) return null;
  const tr = state.tr.addMark(from, to, markType.create());
  // Nearby delimiters can change how the saved span parses. Atoms are opaque
  // to inline markdown, so use a placeholder instead of parsing their sources.
  const children: ProseMirrorNode[] = [];
  tr.doc.resolve(from).parent.forEach((node) => {
    children.push(
      node.isAtom && !node.isText && node.type.name !== "hardBreak"
        ? state.schema.text("\uFFFC", node.marks)
        : node,
    );
  });
  const paragraph = state.schema.nodes.paragraph!.create(null, children);
  const markdown = serializeEditorDoc(state.doc.type.create(null, paragraph)).value;
  const rebuilt = buildTiptapContent(markdown, () => null, { blocks: false });
  const restored = state.schema.nodeFromJSON({ type: "doc", content: rebuilt });
  return paragraph.content.eq(restored.firstChild!.content) ? tr : null;
}

/**
 * The composer writes italic and bold as `*text*` and `**text**`, so it keeps
 * only the `*` shortcuts. Tiptap's `_` rules fire on identifiers like
 * `node_modules` or `__init__` and format back to an earlier underscore.
 */
export const ComposerItalicExtension = Italic.extend({
  addInputRules() {
    return [markInputRuleOutsideCode(starInputRegex, this.type)];
  },
  addPasteRules() {
    return [markPasteRule({ find: starPasteRegex, type: this.type })];
  },
});

export const ComposerBoldExtension = Bold.extend({
  addInputRules() {
    return [markInputRuleOutsideCode(boldStarInputRegex, this.type)];
  },
});

export const ComposerStrikeExtension = Strike.extend({
  addInputRules() {
    return [markInputRuleOutsideCode(strikeInputRegex, this.type)];
  },
});

function withoutBlockChords<Shortcuts extends Record<string, unknown>>(
  shortcuts: Shortcuts | undefined,
  drop: readonly string[],
): Shortcuts {
  return Object.fromEntries(
    Object.entries(shortcuts ?? {}).filter(([key]) => !drop.includes(key)),
  ) as Shortcuts;
}

const LIST_ITEM_CONTENT = "paragraph list*";

export const ComposerTaskListExtension = TaskList.extend({
  addKeyboardShortcuts() {
    return withoutBlockChords(this.parent?.(), ["Mod-Shift-9"]);
  },
});

const LIST_NESTING_KEYS = ["Tab", "Shift-Tab"];

const TASK_CHECK_ICON_SVG = `<svg aria-hidden="true" viewBox="0 0 24 24" ${ICON_SVG_ROOT_ATTRIBUTES}>${iconSvgElements(Check)}</svg>`;

/**
 * Task list items keep their exact source indent in an attribute so nesting
 * round-trips byte-identically. Checkbox case (`[X]`) normalizes to `[x]` —
 * the same fixed-point deal as `__bold__` becoming `**bold**`.
 */
export const ComposerTaskItemExtension = TaskItem.extend({
  content: LIST_ITEM_CONTENT,
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: { default: "" },
      markerSpace: { default: " " },
      contentSpace: { default: null },
    };
  },
  addKeyboardShortcuts() {
    return withoutBlockChords(this.parent?.(), LIST_NESTING_KEYS);
  },
  addNodeView() {
    const render = this.parent?.();
    if (!render) return null;
    return (props) => {
      const view = render(props);
      const label = view.dom.querySelector("label");
      // Tiptap copies config on every extend(), so the parent chain runs this once per level.
      if (label && !label.querySelector("svg")) {
        label.insertAdjacentHTML("beforeend", TASK_CHECK_ICON_SVG);
      }
      return view;
    };
  },
}).configure({ nested: true });

export const ComposerCodeBlockExtension = CodeBlock.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      language: { default: "" },
      fence: { default: "```" },
      close: { default: "\n```" },
    };
  },
  addKeyboardShortcuts() {
    return {
      ...withoutBlockChords(this.parent?.(), ["Mod-Alt-c"]),
      Backspace: () => unwrapCodeBlockAtStart(this.editor),
    };
  },
});

function unwrapCodeBlockAtStart(editor: Editor): boolean {
  const { $from, empty } = editor.state.selection;
  if (!empty || $from.parent.type.name !== "codeBlock" || $from.parentOffset !== 0) return false;
  const { schema } = editor.state;
  const paragraphs = $from.parent.textContent
    .split("\n")
    .map((line) => schema.nodes.paragraph!.create(null, line ? schema.text(line) : null));
  const start = $from.before();
  const tr = editor.state.tr.replaceWith(start, $from.after(), paragraphs);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, start + 1)));
  return true;
}

const ComposerListItemExtension = ListItem.extend({
  content: LIST_ITEM_CONTENT,
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: { default: "" },
      marker: { default: "-" },
      space: { default: " " },
    };
  },
  addCommands() {
    return {
      ...this.parent?.(),
      // Tiptap's Cmd/Option/Shift+Backspace join backward, which would nest an item under the one above.
      joinBackward:
        () =>
        ({ state, dispatch }) =>
          ((listItemTypeAt(state.selection.$from) !== null ||
            startsBelowList(state.selection.$from)) &&
            joinTextblockBackward(state, dispatch)) ||
          joinBackward(state, dispatch),
      // Cmd/Option+Delete join forward, which would nest the next item under this one.
      joinForward:
        () =>
        ({ state, dispatch }) =>
          (listItemTypeAt(state.selection.$from) !== null && deleteAcrossList(state, dispatch)) ||
          joinForward(state, dispatch),
    };
  },
  addKeyboardShortcuts() {
    return {
      ...withoutBlockChords(this.parent?.(), LIST_NESTING_KEYS),

      // Replacing Tiptap's Backspace drops its undoInputRule, which keeps a just-typed "+ " literal.
      Backspace: () => this.editor.commands.undoInputRule() || backspaceAcrossList(this.editor),
      Delete: () => deleteAcrossList(this.editor.state, this.editor.view.dispatch),
    };
  },

  renderHTML({ node, HTMLAttributes }) {
    const marker = String(node.attrs.marker);
    return [
      "li",
      mergeAttributes(HTMLAttributes, {
        "data-marker": marker,
        "data-marker-width": Math.min(marker.length, 10),
      }),
      0,
    ];
  },
});

export const ComposerListExtensions = [
  BulletList.extend({
    addProseMirrorPlugins() {
      return [...(this.parent?.() ?? []), listNormalizationPlugin(this.editor)];
    },
    addKeyboardShortcuts() {
      return withoutBlockChords(this.parent?.(), ["Mod-Shift-8"]);
    },
  }),
  OrderedList.extend({
    addKeyboardShortcuts() {
      return withoutBlockChords(this.parent?.(), ["Mod-Shift-7"]);
    },
  }),
  ComposerListItemExtension,
];

/**
 * Tiptap adds typed text to the document before the input rule it completes runs. Backspace can
 * undo only the rule, so normalization leaves text that a rule is about to convert.
 */
function readInputRulePatterns(editor: Editor): RegExp[] {
  return editor.extensionManager.extensions.flatMap((extension) => {
    const addInputRules = getExtensionField<AnyConfig["addInputRules"]>(
      extension,
      "addInputRules",
      {
        name: extension.name,
        options: extension.options,
        storage: extension.storage,
        editor,
        type: getSchemaTypeByName(extension.name, editor.schema),
      },
    );
    return (addInputRules?.() ?? []).flatMap(({ find }) => (find instanceof RegExp ? [find] : []));
  });
}

/** Reads only the diff-like lines around each position, so typing a list marker never walks the draft. */
function dropDiffHunkLines(doc: ProseMirrorNode, positions: Set<number>): void {
  const lineAt = (index: number) => {
    const node = doc.maybeChild(index);
    return node?.type.name === "paragraph" ? paragraphText(node) : "";
  };
  let scanned = 0;
  for (const pos of [...positions].sort((a, b) => a - b)) {
    const $pos = doc.resolve(pos);
    if ($pos.depth !== 0 || $pos.index() < scanned) continue;
    let header = $pos.index() - 1;
    while (header >= scanned && /^[ +\-\\]/.test(lineAt(header))) header -= 1;
    scanned = $pos.index() + 1;
    if (header < 0 || !lineAt(header).startsWith("@@ ")) continue;
    const inHunk = trackDiffHunk();
    let index = header;
    let linePos = $pos.posAtIndex(header);
    while (inHunk(lineAt(index))) {
      positions.delete(linePos);
      linePos += doc.child(index).nodeSize;
      index += 1;
    }
    scanned = Math.max(scanned, index);
  }
}

/** Only changed top-level paragraphs can acquire a literal list prefix outside an input rule. */
function listNormalizationPlugin(editor: Editor) {
  const key = new PluginKey<Set<number>>("composerListNormalization");
  const inputRulePatterns = readInputRulePatterns(editor);
  return new Plugin<Set<number>>({
    key,
    state: {
      init: () => new Set<number>(),
      // Each state owns its copy because appendTransaction rewrites it in place.
      apply(tr, value) {
        const next = tr.getMeta(key) as Set<number> | undefined;
        return new Set(next ?? value);
      },
    },
    props: {
      handleDOMEvents: {
        // ProseMirror tags the DOM flush after compositionend as composition, so nothing else would normalize.
        compositionend(view) {
          setTimeout(() => {
            if (!view.isDestroyed && !view.composing && (key.getState(view.state)?.size ?? 0) > 0) {
              view.dispatch(view.state.tr);
            }
          });
          return false;
        },
      },
    },
    appendTransaction(transactions, oldState, state) {
      const prior = key.getState(oldState) ?? new Set<number>();
      const pending = key.getState(state)!;
      pending.clear();
      // Tiptap's undoInputRule (Backspace right after a rule) restores the typed text on purpose.
      const undoesInputRule = oldState.plugins.some(
        (plugin) => plugin.spec.isInputRules && plugin.getState(oldState),
      );
      if (undoesInputRule || transactions.some(isHistoryTransaction)) {
        return null;
      }
      if (prior.size === 0 && !transactions.some((tr) => tr.docChanged)) return null;
      const changes = combineTransactionSteps(oldState.doc, [...transactions]);
      for (const pos of prior) {
        const mapped = changes.mapping.mapResult(pos, 1);
        if (!mapped.deleted) pending.add(mapped.pos);
      }
      for (const { newRange } of getChangedRanges(changes)) {
        state.doc.nodesBetween(newRange.from, newRange.to, (node, pos) => {
          if (node.type.name !== "paragraph") return false;
          const parsed = parseListPrefix(paragraphText(node));
          // Typing after a marker left literal keeps it literal; only an edit reaching the marker converts.
          if (parsed && newRange.from <= pos + 1 + parsed.markerLength) pending.add(pos);
          return false;
        });
      }
      // The next non-composition transaction can normalize after the browser finishes its DOM edits.
      if (editor.view.composing || transactions.some((tr) => tr.getMeta("composition") != null))
        return null;

      if (!pending.size) return null;
      dropDiffHunkLines(state.doc, pending);
      const first = transactions[0]!;
      const edit: Transaction = first.getMeta("appendedTransaction") ?? first;
      const typing = changeKindOf(edit) === "insert";
      const tr = state.tr;
      for (const pos of [...pending].sort((a, b) => b - a)) {
        pending.delete(pos);
        if (state.doc.resolve(pos).depth !== 0) continue;
        const node = state.doc.nodeAt(pos);
        if (node?.type.name !== "paragraph") continue;
        const text = paragraphText(node);
        const parsed = parseListPrefix(text);
        // Input rules only introduce unindented top-level lists; keep the same boundary here.
        if (!parsed || parsed.prefix.indent) continue;
        const { prefix, markerLength } = parsed;
        if (
          Object.values(state.schema.marks).some((mark) => node.rangeHasMark(0, markerLength, mark))
        )
          continue;
        const active = state.selection.$from.depth === 1 && state.selection.$from.before(1) === pos;
        const content = text.slice(markerLength);
        const textBeforeCaret = text.slice(0, state.selection.$from.parentOffset);
        const awaitsInputRule =
          typing && inputRulePatterns.some((pattern) => pattern.test(textBeforeCaret));
        // Keep `- ` and unfinished task markers literal while the user is entering the gesture.
        if (
          active &&
          (awaitsInputRule ||
            (prefix.kind === "task"
              ? !prefix.contentSpace
              : prefix.kind === "bullet" &&
                prefix.marker === "-" &&
                (!content || /^\[(?:[ xX]\]?)?$/.test(content))))
        ) {
          pending.add(pos);
          continue;
        }
        if (prefix.kind !== "task" && !prefix.space) continue;
        const listType =
          state.schema.nodes[
            prefix.kind === "task"
              ? "taskList"
              : prefix.kind === "ordered"
                ? "orderedList"
                : "bulletList"
          ];
        if (!listType) continue;
        const attrs =
          prefix.kind === "ordered" ? { start: Number.parseInt(prefix.marker, 10) || 1 } : {};
        const $from = tr.doc.resolve(pos + 1);
        const range = $from.blockRange();
        const wrapping = range && findWrapping(range, listType, attrs);
        if (!range || !wrapping) continue;
        tr.wrap(range, wrapping);
        tr.setNodeMarkup(
          pos + 1,
          undefined,
          prefix.kind === "task"
            ? {
                checked: prefix.checked,
                indent: prefix.indent,
                markerSpace: prefix.markerSpace,
                contentSpace: prefix.contentSpace,
              }
            : { indent: prefix.indent, marker: prefix.marker, space: prefix.space },
        );
        tr.delete(pos + 3, pos + 3 + markerLength);
        joinCompatibleLists(tr, pos + tr.doc.nodeAt(pos)!.nodeSize);
        joinCompatibleLists(tr, pos);
      }
      if (!tr.docChanged) return null;
      const mapped = new Set(
        [...pending].flatMap((pos) => {
          const result = tr.mapping.mapResult(pos, 1);
          return result.deleted ? [] : [result.pos];
        }),
      );
      return tr.setMeta(key, mapped);
    },
  });
}

function paragraphText(node: ProseMirrorNode): string {
  return node.textBetween(0, node.content.size, undefined, "\ufffc");
}

/** Rebuilding from Markdown merges adjacent lists of one type whose markers share a delimiter. */
function joinCompatibleLists(tr: Transaction, pos: number): void {
  const $pos = tr.doc.resolve(pos);
  const before = $pos.nodeBefore;
  const after = $pos.nodeAfter;
  const delimiter = (list: ProseMirrorNode) =>
    String(list.firstChild?.attrs.marker ?? "").slice(-1);
  if (
    before &&
    after &&
    before.type === after.type &&
    delimiter(before) === delimiter(after) &&
    canJoin(tr.doc, pos)
  ) {
    tr.join(pos);
  }
}

const ComposerBlockquoteExtension = Blockquote.extend({
  content: "paragraph+",
  addAttributes() {
    return { ...this.parent?.(), prefix: { default: "> " } };
  },
  addKeyboardShortcuts() {
    return withoutBlockChords(this.parent?.(), ["Mod-Shift-b"]);
  },
});

const ComposerHorizontalRuleExtension = HorizontalRule.extend({
  addAttributes() {
    return { ...this.parent?.(), source: { default: "---" } };
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        appendTransaction: (transactions, _, state) => {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          if (state.doc.lastChild?.type.name !== "horizontalRule") return null;
          return state.tr.insert(state.doc.content.size, state.schema.nodes.paragraph!.create());
        },
      }),
    ];
  },
});

const ComposerHeadingExtension = Heading.extend({
  addAttributes() {
    return { ...this.parent?.(), space: { default: " " } };
  },

  addKeyboardShortcuts() {
    return {};
  },
});

export const ComposerBlockExtensions = [
  ComposerBlockquoteExtension,
  ComposerHorizontalRuleExtension,
  ComposerHeadingExtension,
];

function alignListItemWithSiblings(tr: Transaction, itemType: string): void {
  const $pos = tr.selection.$from;

  if ($pos.depth < 3 || $pos.node(-1).type.name !== itemType) return;
  const item = $pos.node(-1);
  const list = $pos.node(-2);
  const index = $pos.index(-2);
  const sibling =
    index > 0 ? list.child(index - 1) : index + 1 < list.childCount ? list.child(index + 1) : null;
  if (!sibling) return;
  const attrs: Record<string, unknown> = { ...item.attrs, indent: sibling.attrs.indent };
  if (item.type.name === "taskItem") {
    attrs.markerSpace = sibling.attrs.markerSpace;
  } else {
    const marker = typeof sibling.attrs.marker === "string" ? sibling.attrs.marker : "-";
    attrs.marker = index > 0 && /^\d+[.)]$/.test(marker) ? nextOrderedMarkerText(marker) : marker;
  }
  tr.setNodeMarkup($pos.before(-1), undefined, attrs);
  // Nested items must reach the item's content column. A wider marker (`9.` to `10.`) needs it for
  // split-off items, and a lifted item adopts later siblings that keep their narrower indent.
  let nested = Number.POSITIVE_INFINITY;
  item.forEach((list) => {
    if (!LIST_NODE_NAMES.has(list.type.name)) return;
    list.forEach((child) => {
      nested = Math.min(nested, indentWidth(itemIndent(child.attrs)));
    });
  });
  const shift = itemContentColumn(item.type.name, attrs) - nested;
  if (shift > 0) shiftNestedItems(tr, item, $pos.before(-1), itemIndent(attrs), shift);
  if (typeof attrs.marker === "string" && /^\d+[.)]$/.test(attrs.marker)) {
    renumberFollowingItems(tr, $pos.before(-2), index, attrs.marker);
  }
}

export function renumberFollowingItems(
  tr: Transaction,
  listPos: number,
  index: number,
  marker: string,
): void {
  const list = tr.doc.nodeAt(listPos);
  if (!list) return;
  let pos = listPos + 1;
  let previous = marker;
  list.forEach((child, _, childIndex) => {
    if (childIndex > index) {
      previous = nextOrderedMarkerText(previous);
      if (child.attrs.marker !== previous) {
        const attrs = { ...child.attrs, marker: previous };
        tr.setNodeMarkup(pos, undefined, attrs);
        const shift =
          itemContentColumn(child.type.name, attrs) -
          itemContentColumn(child.type.name, child.attrs);
        // A narrower marker leaves them in place: they still nest, and moving left can un-nest them.
        if (shift > 0) shiftNestedItems(tr, child, pos, itemIndent(child.attrs), shift);
      }
    }
    pos += child.nodeSize;
  });
}

function itemIndent(attrs: ProseMirrorNode["attrs"]): string {
  return typeof attrs.indent === "string" ? attrs.indent : "";
}

function itemContentColumn(typeName: string, attrs: ProseMirrorNode["attrs"]): number {
  const task = typeName === "taskItem";
  const marker = !task && typeof attrs.marker === "string" && attrs.marker ? attrs.marker : "-";
  const space = task ? attrs.markerSpace : attrs.space;
  return contentColumn(itemIndent(attrs), marker.length, typeof space === "string" ? space : " ");
}

// A nested indent is literal whitespace, so it does not follow an ancestor's marker width.
// Reload nests by literal prefix: every moved indent keeps `prefix` and pads the rest with spaces.
function shiftNestedItems(
  tr: Transaction,
  item: ProseMirrorNode,
  itemPos: number,
  prefix: string,
  shift: number,
): void {
  const prefixWidth = indentWidth(prefix);
  let pos = itemPos + 1;
  item.forEach((list) => {
    if (LIST_NODE_NAMES.has(list.type.name)) {
      let childPos = pos + 1;
      list.forEach((child) => {
        const indent = itemIndent(child.attrs);
        const padding = indentWidth(indent) + shift - prefixWidth;
        const attrs = { ...child.attrs, indent: prefix + " ".repeat(padding) };
        if (attrs.indent !== indent) tr.setNodeMarkup(childPos, undefined, attrs);
        const childShift =
          itemContentColumn(child.type.name, attrs) -
          itemContentColumn(child.type.name, child.attrs);
        shiftNestedItems(tr, child, childPos, prefix, childShift);
        childPos += child.nodeSize;
      });
    }
    pos += list.nodeSize;
  });
}

// Only `- [ ]` items become task nodes; `* [ ]`, `+ [ ]` and `1. [ ]` keep the checkbox as text.
function leadingCheckboxLength(paragraph: ProseMirrorNode): number {
  const first = paragraph.firstChild;
  if (!first?.isText) return 0;
  return /^\[[ xX]\](?:[ \t]+|$)/.exec(first.text ?? "")?.[0].length ?? 0;
}

function renumberAdoptedOrderedList(tr: Transaction, before: ResolvedPos): void {
  const after = tr.selection.$from;
  if (before.depth < 3 || after.depth < 3 || before.node(-2).type.name !== "orderedList") return;
  if (before.index(-2) + 1 >= before.node(-2).childCount) return;
  if (before.node(-1).lastChild?.type.name === "orderedList") return;
  const item = after.node(-1);
  const last = item.lastChild;
  if (last?.type.name !== "orderedList" || last.childCount === 0) return;
  const delimiter = String(last.child(0).attrs.marker).slice(-1);
  if (delimiter !== "." && delimiter !== ")") return;
  const listPos = after.before(-1) + item.nodeSize - 1 - last.nodeSize;
  if (last.attrs.start !== 1) tr.setNodeMarkup(listPos, undefined, { ...last.attrs, start: 1 });
  renumberFollowingItems(tr, listPos, -1, `0${delimiter}`);
}

/** `prepare` runs first in the same transaction, which the split then reads. */
export function splitOrLiftListItem(editor: Editor, prepare: Command): boolean {
  const $from = editor.state.selection.$from;
  const itemType = listItemTypeAt($from);
  if (!itemType) return false;
  const emptyItem = $from.parent.content.size === 0;

  const move: Command = ({ commands, tr }) => {
    const $pos = tr.selection.$from;
    const checkbox = itemType === "listItem" ? leadingCheckboxLength($pos.parent) : 0;
    const task = checkbox > 0 && $pos.parentOffset >= checkbox;
    const emptyTask = task && checkbox === $pos.parent.content.size;
    const empty = emptyItem || emptyTask;
    const item = $pos.node(-1);
    const box = $pos.parent.textContent.slice(0, checkbox);
    if (
      !empty &&
      tr.selection.empty &&
      $pos.parentOffset === checkbox &&
      (item.attrs.checked || /x/i.test(box))
    ) {
      const text = box ? tr.doc.type.schema.text(box.replace(/x/i, " ")) : null;
      const line = $pos.parent.type.create(null, text);
      tr.insert(
        $pos.before(-1),
        item.type.create({ ...item.attrs, checked: false }, line),
      ).scrollIntoView();
      alignListItemWithSiblings(tr, itemType);
      return true;
    }
    // Lift before clearing the checkbox: liftListItem reads positions through tr.mapping.
    const before = empty && $pos.sameParent(tr.selection.$to) ? $pos : null;
    const moved =
      (!emptyTask &&
        commands.splitListItem(
          itemType,
          itemType === "taskItem" ? { checked: false } : { space: " " },
        )) ||
      (empty && commands.liftListItem(itemType));
    if (!moved) return false;
    if (emptyTask) tr.delete(tr.selection.$from.start(), tr.selection.$from.end());
    alignListItemWithSiblings(tr, itemType);
    if (before && before.depth > tr.selection.$from.depth) renumberAdoptedOrderedList(tr, before);
    if (task && !empty) tr.insertText("[ ] ", tr.selection.from);
    return true;
  };
  return editor.can().command(move) && editor.chain().command(prepare).command(move).run();
}

export function convertBulletItemToTask(
  tr: Transaction,
  from: number,
  to: number,
  checked: boolean,
): void {
  tr.delete(from, to);
  const $pos = tr.doc.resolve(from);
  const item = $pos.node(-1);
  const list = $pos.node(-2);
  const index = $pos.index(-2);
  const { schema } = tr.doc.type;
  const before: ProseMirrorNode[] = [];
  const after: ProseMirrorNode[] = [];
  list.forEach((child, _, childIndex) => {
    if (childIndex < index) before.push(child);
    else if (childIndex > index) after.push(child);
  });

  const markerSpace =
    typeof item.attrs.space === "string" && item.attrs.space ? item.attrs.space : " ";
  const task = schema.nodes.taskItem!.create(
    { checked, indent: item.attrs.indent, markerSpace },
    item.content,
  );
  const lists = [
    ...(before.length > 0 ? [list.copy(Fragment.from(before))] : []),
    schema.nodes.taskList!.create(null, task),
    ...(after.length > 0 ? [list.copy(Fragment.from(after))] : []),
  ];
  const listStart = $pos.before(-2);
  tr.replaceWith(listStart, listStart + list.nodeSize, lists);

  const caret = listStart + (before.length > 0 ? lists[0]!.nodeSize : 0) + 3;
  tr.setSelection(TextSelection.create(tr.doc, caret));
}

function listItemTypeAt($pos: ResolvedPos): "listItem" | "taskItem" | null {
  const name = $pos.depth > 1 ? $pos.node(-1).type.name : null;
  return name === "listItem" || name === "taskItem" ? name : null;
}

function backspaceAcrossList(editor: Editor): boolean {
  const { state } = editor;
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset !== 0) return false;
  const itemType = listItemTypeAt($from);
  if (itemType && $from.index(-1) === 0) {
    const lift: Command = ({ commands, tr }) => {
      const moved = commands.liftListItem(itemType);
      if (moved) alignListItemWithSiblings(tr, itemType);
      return moved;
    };
    // A task with no parent list to lift into joins the line above; joinBackward would
    // re-nest it or select the parent line.
    return editor.chain().command(lift).run() || joinTextblockBackward(state, editor.view.dispatch);
  }
  return startsBelowList($from) && joinTextblockBackward(state, editor.view.dispatch);
}

function startsBelowList($from: ResolvedPos): boolean {
  const before = $from.depth === 1 ? $from.node(0).maybeChild($from.index(0) - 1) : null;
  return (
    before !== null &&
    LIST_NODE_NAMES.has(before.type.name) &&
    $from.parent.type.name !== "codeBlock"
  );
}

function deleteAcrossList(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.depth === 0) return false;
  if ($from.parentOffset !== $from.parent.content.size) return false;
  const next = Selection.findFrom(state.doc.resolve($from.after()), 1, true);
  if (!next) return false;
  if (next.$from.parent.type.name === "codeBlock") return $from.parent.type.name !== "codeBlock";
  if (!listItemTypeAt($from) && !listItemTypeAt(next.$from)) return false;
  return joinTextblockForward(state, dispatch);
}
