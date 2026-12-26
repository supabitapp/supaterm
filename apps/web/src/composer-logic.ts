import type { ClientSettings } from "@supaterm/contracts/settings";
import type { AssistantCitation } from "@supaterm/contracts/assistantCitations";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import { composerRequiresModifier } from "@supaterm/client-runtime/composer-shortcut-context";
import type { ComposerPathSearchTarget } from "@supaterm/client-runtime/state/threads";
import {
  serializeAssistantCitation,
  withAssistantCitationComment,
} from "@supaterm/shared/assistantCitations";
import type { ComposerContextReferenceOccurrence } from "@supaterm/shared/composerContextReferences";
import { detectComposerTrigger, type ComposerTrigger } from "@supaterm/shared/composerTrigger";
import {
  splitPromptIntoComposerSegments,
  type ComposerPromptSegment,
} from "@supaterm/client-runtime/composer-editor/mentions";

import {
  formatShortcutLabel,
  resolveShortcutCommand,
  shortcutLabelForCommand,
  type ShortcutEventLike,
  type ShortcutMatchContext,
} from "./keybindings";
import { isMacPlatform } from "./lib/utils";

export type ComposerSubmissionIntent = "foreground" | "background" | "next" | "alternate";

/** Past a space, an `@` search that no name fits may be prose, so it shows no menu and owns no keys. */
export function isComposerMenuShown(trigger: ComposerTrigger | null, itemCount: number): boolean {
  if (!trigger) return false;
  if (itemCount > 0) return true;
  if (trigger.kind === "secret" || trigger.kind === "slash-skill") return false;
  return trigger.kind !== "path" || !/\s/u.test(trigger.query);
}

export function isPathSuggestionCurrent(
  searchTarget: ComposerPathSearchTarget,
  trigger: ComposerTrigger | null,
  environmentId: EnvironmentId | null,
  cwd: string | null,
) {
  return (
    trigger?.kind === "path" &&
    searchTarget.environmentId === environmentId &&
    searchTarget.cwd === cwd &&
    // Past a space the menu only offers names that contain the query, whichever search found them.
    (searchTarget.query === trigger.query.trim() || /\s/u.test(trigger.query))
  );
}

export function formatAssistantCitationForComposer(citation: AssistantCitation, comment = "") {
  return `${serializeAssistantCitation(withAssistantCitationComment(citation, comment))} `;
}

export function composerShortcutContext(input: {
  isDraftThread: boolean;
  isRunning: boolean;
  requiresModifier: boolean;
}) {
  return {
    composerFocus: true,
    editableFocus: true,
    draftThreadRoute: input.isDraftThread,
    turnRunning: input.isRunning,
    composerRequiresModifier: input.requiresModifier,
  };
}

/**
 * What else a send-and-next chord means in the same thread. A key bound only to send-and-next
 * means nothing else and always leaves.
 */
export function sendAndNextChordMeanings(
  input: Parameters<typeof composerSubmissionIntentForKey>[0],
): { readonly sendsQueuedMessage: boolean; readonly followsUp: boolean } {
  const sendsQueuedMessage =
    resolveShortcutCommand(input.event, input.keybindings, {
      ...(input.platform === undefined ? {} : { platform: input.platform }),
      // The queued row resolves the chord it shows with this same context. Left out, editableFocus
      // would be read from the focused composer.
      context: { terminalFocus: false, editableFocus: false },
    }) === "thread.steerQueuedMessage";
  return {
    sendsQueuedMessage,
    followsUp:
      sendsQueuedMessage ||
      composerSubmissionIntentForKey({ ...input, isRunning: true }) === "alternate",
  };
}

export function composerSubmissionIntentForKey(input: {
  event: ShortcutEventLike & { isComposing?: boolean; keyCode?: number; repeat?: boolean };
  keybindings: ResolvedKeybindingsConfig;
  /** The when-clause context ChatView's shortcut listeners see, so both resolve Enter alike. */
  context: Partial<ShortcutMatchContext> | (() => Partial<ShortcutMatchContext>);
  platform?: string;
  isSoftwareKeyboardOpen: boolean;
  /** Whether the client can show a software keyboard at all, open or not. */
  hasSoftwareKeyboard: boolean;
  isDraftThread: boolean;
  isRunning?: boolean;
  sendShortcut?: ClientSettings["sendShortcut"];
  prompt?: string;
}): ComposerSubmissionIntent | null {
  const { event } = input;
  if (event.isComposing || event.keyCode === 229 || event.repeat) return null;
  // A software keyboard's Enter has no physical key behind it, so its `code` is empty. Android
  // resizes both viewports for the keyboard, which the viewport check reads as a window resize.
  // Dictation and macro tools on a computer inject Enter with an empty `code` too, and theirs sends.
  const isSoftwareKeyboardEnter =
    input.isSoftwareKeyboardOpen || (input.hasSoftwareKeyboard && event.code === "");
  if (isSoftwareKeyboardEnter && event.key === "Enter" && !event.metaKey && !event.ctrlKey)
    return null;
  const command = resolveShortcutCommand(event, input.keybindings, {
    ...(input.platform === undefined ? {} : { platform: input.platform }),
    ...(event.key === "Enter"
      ? {}
      : {
          matchCommand: (candidate) =>
            candidate === "composer.sendAlternate" ||
            candidate === "composer.sendBackground" ||
            candidate === "composer.sendAndNewThread" ||
            candidate === "composer.sendAndNextThread",
        }),
    readContext: () => ({
      ...(typeof input.context === "function" ? input.context() : input.context),
      ...composerShortcutContext({
        isDraftThread: input.isDraftThread,
        isRunning: input.isRunning === true,
        requiresModifier: composerRequiresModifier(input.sendShortcut, input.prompt ?? ""),
      }),
    }),
  });
  if (command === "composer.sendAlternate" && input.isRunning) return "alternate";
  if (command === "composer.sendBackground" && input.isDraftThread) return "background";
  if (command === "composer.sendAndNewThread" && !input.isDraftThread) return "background";
  if (command === "composer.sendAndNextThread" && !input.isDraftThread) return "next";
  // `useChatShortcuts` consumes `thread.steerQueuedMessage` whenever a queued message exists,
  // so reaching here means the queue is empty.
  if (
    (command !== null && command !== "thread.steerQueuedMessage") ||
    event.key !== "Enter" ||
    event.shiftKey ||
    event.altKey
  )
    return null;
  if (
    composerRequiresModifier(input.sendShortcut, input.prompt ?? "") &&
    !event.metaKey &&
    !event.ctrlKey
  )
    return null;
  return "foreground";
}

export type ComposerSendAction = ComposerSubmissionIntent | "newLine";

const COMPOSER_ENTER_KEYS = [
  { shiftKey: false, modKey: false },
  { shiftKey: true, modKey: false },
  { shiftKey: false, modKey: true },
] as const;

/**
 * The first key that runs each composer send action, resolved the way the composer's keydown
 * handler resolves Enter and the send keybindings. Actions without a key are absent.
 */
export function composerSendShortcutLabels(input: {
  keybindings: ResolvedKeybindingsConfig;
  platform: string;
  isDraftThread: boolean;
  isRunning: boolean;
  sendShortcut: ClientSettings["sendShortcut"];
  hasMultilinePrompt: boolean;
  isSoftwareKeyboardOpen: boolean;
}): Partial<Record<ComposerSendAction, string>> {
  const { keybindings, platform, isDraftThread, isRunning } = input;
  const labels: Partial<Record<ComposerSendAction, string>> = {};
  const useMetaForMod = isMacPlatform(platform);
  for (const { shiftKey, modKey } of COMPOSER_ENTER_KEYS) {
    const intent = composerSubmissionIntentForKey({
      event: {
        key: "Enter",
        metaKey: modKey && useMetaForMod,
        ctrlKey: modKey && !useMetaForMod,
        shiftKey,
        altKey: false,
      },
      keybindings,
      context: {},
      platform,
      isSoftwareKeyboardOpen: input.isSoftwareKeyboardOpen,
      hasSoftwareKeyboard: false,
      isDraftThread,
      isRunning,
      sendShortcut: input.sendShortcut,
      prompt: input.hasMultilinePrompt ? "\n" : "",
    });
    // An unmodified Enter the composer does not submit falls through to the editor as a line break.
    const action = intent ?? (modKey ? null : "newLine");
    if (action === null || labels[action] !== undefined) continue;
    labels[action] = formatShortcutLabel(
      { key: "enter", metaKey: false, ctrlKey: false, altKey: false, shiftKey, modKey },
      platform,
    );
  }
  const options = {
    platform,
    context: composerShortcutContext({
      isDraftThread,
      isRunning,
      requiresModifier: composerRequiresModifier(
        input.sendShortcut,
        input.hasMultilinePrompt ? "\n" : "",
      ),
    }),
  };
  const alternate = isRunning
    ? shortcutLabelForCommand(keybindings, "composer.sendAlternate", options)
    : null;
  const background = shortcutLabelForCommand(
    keybindings,
    isDraftThread ? "composer.sendBackground" : "composer.sendAndNewThread",
    options,
  );
  if (!isDraftThread && !isRunning && labels.next === undefined) {
    const next = shortcutLabelForCommand(keybindings, "composer.sendAndNextThread", options);
    if (next) labels.next = next;
  }
  if (alternate && labels.alternate === undefined) labels.alternate = alternate;
  if (background && labels.background === undefined) labels.background = background;
  return labels;
}

function clampCursor(text: string, cursor: number): number {
  if (!Number.isFinite(cursor)) return text.length;
  return Math.max(0, Math.min(text.length, Math.floor(cursor)));
}

export function expandCollapsedComposerCursor(
  text: string,
  cursorInput: number,
  literalText = false,
): number {
  if (literalText) return clampCursor(text, cursorInput);
  const collapsedCursor = clampCursor(text, cursorInput);
  const segments = splitPromptIntoComposerSegments(text);
  if (segments.length === 0) {
    return collapsedCursor;
  }

  let remaining = collapsedCursor;
  let expandedCursor = 0;

  for (const segment of segments) {
    if (
      segment.type === "mention" ||
      segment.type === "citation" ||
      segment.type === "context-reference"
    ) {
      const expandedLength = segment.source.length;
      if (remaining <= 1) {
        return expandedCursor + (remaining === 0 ? 0 : expandedLength);
      }
      remaining -= 1;
      expandedCursor += expandedLength;
      continue;
    }
    if (segment.type === "skill" || segment.type === "secret") {
      const expandedLength = segment.source.length;
      if (remaining <= 1) {
        return expandedCursor + (remaining === 0 ? 0 : expandedLength);
      }
      remaining -= 1;
      expandedCursor += expandedLength;
      continue;
    }

    const segmentLength = segment.text.length;
    if (remaining <= segmentLength) {
      return expandedCursor + remaining;
    }
    remaining -= segmentLength;
    expandedCursor += segmentLength;
  }

  return expandedCursor;
}

function collapsedSegmentLength(segment: ComposerPromptSegment): number {
  if (segment.type === "text") {
    return segment.text.length;
  }
  return 1;
}

function clampCollapsedComposerCursorForSegments(
  segments: ReadonlyArray<ComposerPromptSegment>,
  cursorInput: number,
): number {
  const collapsedLength = segments.reduce(
    (total, segment) => total + collapsedSegmentLength(segment),
    0,
  );
  if (!Number.isFinite(cursorInput)) {
    return collapsedLength;
  }
  return Math.max(0, Math.min(collapsedLength, Math.floor(cursorInput)));
}

export function clampCollapsedComposerCursor(
  text: string,
  cursorInput: number,
  literalText = false,
): number {
  if (literalText) return clampCursor(text, cursorInput);
  return clampCollapsedComposerCursorForSegments(
    splitPromptIntoComposerSegments(text),
    cursorInput,
  );
}

export function collapseExpandedComposerCursor(
  text: string,
  cursorInput: number,
  literalText = false,
  contextReferences?: ReadonlyArray<ComposerContextReferenceOccurrence>,
): number {
  if (literalText) return clampCursor(text, cursorInput);
  const expandedCursor = clampCursor(text, cursorInput);
  const segments = splitPromptIntoComposerSegments(text, contextReferences);
  if (segments.length === 0) {
    return expandedCursor;
  }

  let remaining = expandedCursor;
  let collapsedCursor = 0;

  for (const segment of segments) {
    if (
      segment.type === "mention" ||
      segment.type === "citation" ||
      segment.type === "context-reference"
    ) {
      const expandedLength = segment.source.length;
      if (remaining === 0) {
        return collapsedCursor;
      }
      if (remaining <= expandedLength) {
        return collapsedCursor + 1;
      }
      remaining -= expandedLength;
      collapsedCursor += 1;
      continue;
    }
    if (segment.type === "skill" || segment.type === "secret") {
      const expandedLength = segment.source.length;
      if (remaining === 0) {
        return collapsedCursor;
      }
      if (remaining <= expandedLength) {
        return collapsedCursor + 1;
      }
      remaining -= expandedLength;
      collapsedCursor += 1;
      continue;
    }

    const segmentLength = segment.text.length;
    if (remaining <= segmentLength) {
      return collapsedCursor + remaining;
    }
    remaining -= segmentLength;
    collapsedCursor += segmentLength;
  }

  return collapsedCursor;
}

export function pastedPathQueryLength(
  lineBefore: string,
  pasted: string,
  pathQueryActive = true,
): number {
  if (!pathQueryActive) return 0;
  if (detectComposerTrigger(lineBefore, lineBefore.length)?.kind !== "path") return 0;
  return /^\S*/.exec(pasted)![0].length;
}

export function composerStateAtPromptEnd(
  text: string,
  literalText = false,
): {
  cursor: number;
  trigger: ComposerTrigger | null;
} {
  const cursor = collapseExpandedComposerCursor(text, text.length, literalText);
  return {
    cursor,
    trigger: literalText ? null : detectComposerTrigger(text, text.length),
  };
}
