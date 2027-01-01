import type { ComposerTrigger } from "@supaterm/shared/composerTrigger";
import type { Dispatch, RefObject, SetStateAction } from "react";

import type { ChatComposerProps } from "./ChatComposer";
import {
  type ComposerSubmissionIntent,
  collapseExpandedComposerCursor,
  composerSubmissionIntentForKey,
  isComposerMenuShown,
} from "../../composer-logic";
import {
  type ComposerListEdit,
  listContinuationForEnter,
  listIndentForTab,
  listOutdentForTab,
} from "@supaterm/client-runtime/composer-editor/list-continuation";
import { composerTargetKey } from "../../composerDraftStore";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import type { ComposerCommandItem } from "./ComposerCommandMenu";
import {
  NO_PROMPT_HISTORY_MENTIONS,
  stepComposerPromptHistory,
  type ComposerPromptHistory,
  type ComposerPromptHistoryMentions,
  type ComposerPromptHistoryPosition,
} from "./composerPromptHistory";
import {
  resolveComposerDispatchMode,
  type ComposerDispatchMode,
} from "@supaterm/client-runtime/state/composer-dispatch";
import type { ReferenceContextRecord } from "../../lib/composerContextRecords";

const continueListForEnter = (value: string, start: number, end: number) =>
  start === end ? listContinuationForEnter(value, start) : null;

/**
 * The composer's key handling inside the editor: send shortcuts, the slash/mention menu,
 * Escape cancelling a queued-message edit, ArrowUp editing the latest queued message before
 * prompt history, and list continuation. The returned handlers read the inputs captured by the
 * render that built them.
 */
export function composerCommandKeyHandler(input: {
  readonly keybindings: ChatComposerProps["keybindings"];
  readonly getShortcutContext: ChatComposerProps["getShortcutContext"];
  readonly sendShortcut: ChatComposerProps["settings"]["sendShortcut"];
  readonly composerRichTextEnabled: ChatComposerProps["settings"]["composerRichTextEnabled"];
  readonly routeKind: ChatComposerProps["routeKind"];
  readonly turnRunning: boolean;
  readonly canSteer: boolean;
  readonly followUpBehavior: ChatComposerProps["settings"]["followUpBehavior"];
  readonly isSoftwareKeyboardOpen: boolean;
  readonly hasSoftwareKeyboard: boolean;
  readonly isLiteralPendingAnswer: boolean;
  readonly isEditingQueuedMessage: boolean;
  readonly readPromptHistory: ChatComposerProps["readPromptHistory"];
  readonly canRecallPromptHistory: (targetKey: string, edge: "start" | "end") => boolean;
  readonly pendingPromptHistoryRef: RefObject<{ targetKey: string } | null>;
  readonly promptHistoryPositionRef: RefObject<{
    targetKey: string;
    position: ComposerPromptHistoryPosition;
  } | null>;
  readonly composerDraftTarget: ChatComposerProps["composerDraftTarget"];
  readonly promptRef: ChatComposerProps["promptRef"];
  /** The predicted next prompt, offered only while it shows in the empty composer. */
  readonly promptSuggestion: { readonly text: string; readonly dismiss: () => void } | null;
  readonly composerEditorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly composerMenuItemsRef: RefObject<ComposerCommandItem[]>;
  readonly readActiveComposerMenuItemId: () => string | null;
  readonly setComposerDraftPrompt: (
    target: ChatComposerProps["composerDraftTarget"],
    prompt: string,
  ) => void;
  readonly setComposerDraftReferenceContexts: (
    target: ChatComposerProps["composerDraftTarget"],
    records: ReadonlyArray<ReferenceContextRecord>,
  ) => void;
  readonly setComposerCursor: Dispatch<SetStateAction<number>>;
  readonly setComposerTrigger: (trigger: ComposerTrigger | null) => void;
  readonly clearComposerHighlight: () => void;
  readonly dismissComposerTrigger: (trigger: ComposerTrigger | null) => void;
  readonly nudgeComposerMenuHighlight: (key: "ArrowDown" | "ArrowUp") => void;
  readonly onSelectComposerItem: (item: ComposerCommandItem) => void;
  readonly resolveActiveComposerTrigger: () => { trigger: ComposerTrigger | null };
  readonly readComposerSnapshot: () => { value: string };
  readonly applyPromptReplacement: (
    rangeStart: number,
    rangeEnd: number,
    replacement: string,
    options?: { expandedCursorAfterReplace?: number },
  ) => boolean;
  readonly submitComposer: (
    event: undefined,
    dispatchMode: ComposerDispatchMode,
    submissionIntent: ComposerSubmissionIntent,
  ) => unknown;
  readonly onEditLatestQueuedMessage: ChatComposerProps["onEditLatestQueuedMessage"];
  readonly onCancelQueuedMessageEdit: ChatComposerProps["onCancelQueuedMessageEdit"];
}) {
  const {
    keybindings,
    getShortcutContext,
    sendShortcut,
    composerRichTextEnabled,
    routeKind,
    turnRunning,
    canSteer,
    followUpBehavior,
    isSoftwareKeyboardOpen,
    hasSoftwareKeyboard,
    isLiteralPendingAnswer,
    isEditingQueuedMessage,
    readPromptHistory,
    canRecallPromptHistory,
    pendingPromptHistoryRef,
    promptHistoryPositionRef,
    composerDraftTarget,
    promptRef,
    promptSuggestion,
    composerEditorRef,
    composerMenuItemsRef,
    readActiveComposerMenuItemId,
    setComposerDraftPrompt,
    setComposerDraftReferenceContexts,
    setComposerCursor,
    setComposerTrigger,
    clearComposerHighlight,
    dismissComposerTrigger,
    nudgeComposerMenuHighlight,
    onSelectComposerItem,
    resolveActiveComposerTrigger,
    readComposerSnapshot,
    applyPromptReplacement,
    submitComposer,
    onEditLatestQueuedMessage,
    onCancelQueuedMessageEdit,
  } = input;
  // The composer persists across threads. A recall from thread A must not
  // be treated as active in thread B, where the text-match fallback could
  // otherwise turn B's own draft into a browsing position.
  const promptHistoryTargetKey = composerTargetKey(composerDraftTarget);

  const replacePromptFromHistory = (
    nextPrompt: string,
    mentions: ComposerPromptHistoryMentions,
  ) => {
    promptRef.current = nextPrompt;
    setComposerDraftPrompt(composerDraftTarget, nextPrompt);
    setComposerDraftReferenceContexts(composerDraftTarget, mentions.referenceContexts);
    setComposerCursor(collapseExpandedComposerCursor(nextPrompt, nextPrompt.length));
    setComposerTrigger(null);
    clearComposerHighlight();
  };

  const navigatePromptHistory = (
    direction: "backward" | "forward",
    event: KeyboardEvent,
  ): boolean => {
    if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.isComposing) {
      return false;
    }
    const edge = direction === "backward" ? "start" : "end";
    if (!canRecallPromptHistory(promptHistoryTargetKey, edge)) return false;
    const currentPrompt = promptRef.current;
    const recalled = promptHistoryPositionRef.current;
    // Sending a recalled prompt clears the composer without clearing the ref.
    const position =
      recalled?.targetKey === promptHistoryTargetKey && recalled.position.recalled === currentPrompt
        ? recalled.position
        : null;
    if (position === null && currentPrompt.length > 0) return false;
    // A queued message is newer than anything sent, so it comes before history.
    if (direction === "backward" && position === null && onEditLatestQueuedMessage(event.repeat)) {
      return true;
    }

    if (direction === "forward") {
      pendingPromptHistoryRef.current = null;
    } else if (pendingPromptHistoryRef.current?.targetKey === promptHistoryTargetKey) {
      return true;
    }

    const recallStep = (history: ComposerPromptHistory) => {
      const step = stepComposerPromptHistory({
        direction,
        entries: history.entries,
        position,
        currentPrompt,
      });
      if (!step) return false;
      promptHistoryPositionRef.current = step.position
        ? { targetKey: promptHistoryTargetKey, position: step.position }
        : null;
      replacePromptFromHistory(step.prompt, step.mentions);
      return true;
    };
    const history = readPromptHistory();
    if (recallStep(history)) return true;
    if (direction === "forward" || history.earlier === null) return false;

    const target = event.target;
    const request = { targetKey: promptHistoryTargetKey };
    pendingPromptHistoryRef.current = request;
    const earlier = history.earlier;
    void (async () => {
      // One page per press: a page with no typed prompt leaves the next press to load the one before it.
      await earlier.load();
      if (
        pendingPromptHistoryRef.current === request &&
        promptHistoryPositionRef.current === recalled &&
        promptRef.current === currentPrompt &&
        target instanceof HTMLElement &&
        target.ownerDocument.activeElement === target &&
        canRecallPromptHistory(promptHistoryTargetKey, edge)
      ) {
        recallStep(readPromptHistory());
      }
      if (pendingPromptHistoryRef.current === request) pendingPromptHistoryRef.current = null;
    })();
    return true;
  };

  const applyListEdit = (
    event: KeyboardEvent,
    listEdit: (value: string, start: number, end: number) => ComposerListEdit | null,
  ): boolean => {
    if (!composerRichTextEnabled || isLiteralPendingAnswer || event.isComposing) return false;
    const selection = composerEditorRef.current?.readSelectionRange();
    const snapshot = readComposerSnapshot();
    if (!selection || snapshot.value !== promptRef.current) {
      return false;
    }
    const edit = listEdit(snapshot.value, selection.start, selection.end);
    return (
      edit !== null &&
      applyPromptReplacement(edit.start, edit.end, edit.replacement, {
        expandedCursorAfterReplace: edit.cursorAfter,
      })
    );
  };

  const onComposerCommandKey = (key: string, event: KeyboardEvent, isTaskItem = false) => {
    const submissionIntent = composerSubmissionIntentForKey({
      event,
      keybindings,
      context: () => getShortcutContext(event.target),
      isSoftwareKeyboardOpen,
      hasSoftwareKeyboard,
      isDraftThread: routeKind === "draft",
      isRunning: turnRunning,
      sendShortcut,
      prompt: promptRef.current,
    });
    if (
      key === "Tab" &&
      submissionIntent === null &&
      (event.ctrlKey || event.metaKey || event.altKey)
    ) {
      return false;
    }
    if (key === "Tab" && event.shiftKey && submissionIntent === null) {
      return applyListEdit(event, listOutdentForTab);
    }
    // Only menu-navigation keys need the pre-edit trigger; ordinary typing updates suggestions post-edit.
    const trigger =
      !isLiteralPendingAnswer &&
      (key === "Escape" ||
        key === "ArrowDown" ||
        key === "ArrowUp" ||
        key === "Enter" ||
        key === "Tab" ||
        (key === "ArrowRight" && promptSuggestion !== null))
        ? resolveActiveComposerTrigger().trigger
        : null;
    const menuIsActive =
      isComposerMenuShown(trigger, composerMenuItemsRef.current.length) &&
      (trigger?.kind !== "slash-skill" || composerMenuItemsRef.current.length > 0);
    if (
      promptSuggestion !== null &&
      !menuIsActive &&
      !event.isComposing &&
      !event.shiftKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      promptRef.current === ""
    ) {
      // Accepting only fills the draft; the user still reads it and sends.
      if (key === "Tab" || key === "ArrowRight") {
        replacePromptFromHistory(promptSuggestion.text, NO_PROMPT_HISTORY_MENTIONS);
        return true;
      }
      if (key === "Escape") {
        promptSuggestion.dismiss();
        return true;
      }
    }
    if (key === "Escape") {
      if (event.isComposing || event.keyCode === 229) return false;
      if (menuIsActive) {
        dismissComposerTrigger(trigger);
        return true;
      }
      if (!isEditingQueuedMessage) return false;
      onCancelQueuedMessageEdit();
      return true;
    }
    if (
      menuIsActive &&
      !event.shiftKey &&
      (submissionIntent === null ||
        (submissionIntent === "foreground" && !event.metaKey && !event.ctrlKey))
    ) {
      const currentItems = composerMenuItemsRef.current;
      const selectedItem =
        activeComposerMenuItemRef.current ?? (key === "Tab" ? currentItems[0] : null);
      if (
        (key === "ArrowDown" || key === "ArrowUp") &&
        currentItems.length > 0 &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey
      ) {
        nudgeComposerMenuHighlight(key);
        return true;
      }
      if (key === "Enter" || key === "Tab") {
        const activeItemId = readActiveComposerMenuItemId();
        const selectedItem =
          currentItems.find((item) => item.id === activeItemId) ?? currentItems[0];
        if (selectedItem) {
          onSelectComposerItem(selectedItem);
          return true;
        }
      }
    }
    if ((key === "ArrowUp" || key === "ArrowDown") && submissionIntent === null) {
      return navigatePromptHistory(key === "ArrowUp" ? "backward" : "forward", event);
    }
    if (submissionIntent) {
      submitComposer(
        undefined,
        resolveComposerDispatchMode({
          running: turnRunning,
          alternateModifier: submissionIntent === "alternate",
          activeTurnDefault: followUpBehavior,
          canSteer,
        }),
        submissionIntent,
      );
      return true;
    }
    if (key === "Enter" && isTaskItem) return false;
    if (key === "Enter" || (key === "Tab" && !event.shiftKey)) {
      return applyListEdit(event, key === "Enter" ? continueListForEnter : listIndentForTab);
    }
    return false;
  };

  return {
    onComposerCommandKey,
    acceptPromptSuggestion: () => {
      if (promptSuggestion !== null)
        replacePromptFromHistory(promptSuggestion.text, NO_PROMPT_HISTORY_MENTIONS);
    },
  };
}
