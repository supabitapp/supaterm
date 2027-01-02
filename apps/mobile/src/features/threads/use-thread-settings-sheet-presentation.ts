import { useRef, useState, type RefObject } from "react";
import { Keyboard } from "react-native";
import { KeyboardController, useKeyboardContext } from "react-native-keyboard-controller";

import type { ComposerEditorHandle } from "../../components/ComposerEditor";

type PresentationPhase = "closed" | "opening" | "visible" | "restoring";

/** UIKit completion event from the native-stack patch; absent from upstream event maps. */
export type NavigationWithFinishTransitioning = {
  readonly addListener: (type: "finishTransitioning", callback: () => void) => () => void;
};

const SHEET_DISMISSAL_KEYBOARD_OVERLAP_MS = 300;

/** Gesture dismissal completes before router pop; recent completion means keyboard restoration need not wait again. */
const NATIVE_DISMISSAL_ECHO_WINDOW_MS = 150;

/** Blur/focus costs two keyboard animations; inputView overrides also replay show when removed. */
export function useThreadSettingsSheetPresentation(input: {
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly onKeyboardHold: (held: boolean) => void;
  /** Starts the sheet presentation alongside keyboard dismissal. */
  readonly onPresent: (page: "models" | "reasoning") => void;
}) {
  // Destructured so the compiler keys memoized handlers on the stable editor ref, not on
  // the fresh input object: the finishTransitioning listener re-subscribes on every change.
  const { editorRef, onPresent, onKeyboardHold } = input;
  const { progress } = useKeyboardContext().reanimated;
  const [phase, setPhase] = useState<PresentationPhase>("closed");
  const isActiveRef = useRef(false);
  // Written by the editor's focus handlers; read when restoring focus after dismissal.
  const isEditorFocusedRef = useRef(false);
  const openingIdRef = useRef(0);
  const focusRestoreIdRef = useRef(0);
  const restoreTargetRef = useRef<"keyboard" | "focus" | null>(null);
  const restorePendingRef = useRef(false);
  const lastStackTransitionFinishedAtRef = useRef(0);
  const dismissRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearDismissRestoreTimer = () => {
    if (dismissRestoreTimerRef.current !== null) {
      clearTimeout(dismissRestoreTimerRef.current);
      dismissRestoreTimerRef.current = null;
    }
  };

  const finishPresentation = () => {
    restorePendingRef.current = false;
    clearDismissRestoreTimer();
    focusRestoreIdRef.current += 1;
    onKeyboardHold(false);
    setPhase("closed");
  };

  const open = (page: "models" | "reasoning") => {
    if (isActiveRef.current) {
      return;
    }

    isActiveRef.current = true;
    focusRestoreIdRef.current += 1;
    clearDismissRestoreTimer();
    restorePendingRef.current = false;
    if (phase !== "restoring") {
      const height = KeyboardController.state().height;
      const restoreFocus = isEditorFocusedRef.current || KeyboardController.isVisible();
      restoreTargetRef.current = height > 0 ? "keyboard" : restoreFocus ? "focus" : null;
      onKeyboardHold(true);
    }
    setPhase("opening");

    const openingId = openingIdRef.current + 1;
    openingIdRef.current = openingId;

    requestAnimationFrame(() => {
      if (!isActiveRef.current || openingIdRef.current !== openingId) return;
      if (editorRef.current === null) {
        isActiveRef.current = false;
        finishPresentation();
        return;
      }
      // Pin the thread before UIKit starts moving the keyboard out from under the sheet.
      void KeyboardController.dismiss({ animated: true });
      editorRef.current.blur();
      setPhase("visible");
      onPresent(page);
    });
  };

  const restoreEditorFocus = () => {
    const focusRestoreId = focusRestoreIdRef.current + 1;
    focusRestoreIdRef.current = focusRestoreId;
    let attemptsRemaining = 20;

    // Retry focus restoration if UIKit briefly refuses first responder at the dismissal boundary.
    const restoreFocus = () => {
      if (focusRestoreIdRef.current !== focusRestoreId) {
        return;
      }
      // Android reports the IME visible before it finishes rising. iOS sets progress at the start.
      const restored =
        isEditorFocusedRef.current &&
        (restoreTargetRef.current !== "keyboard" || (Keyboard.isVisible() && progress.get() >= 1));
      if (restored || attemptsRemaining <= 0) {
        finishPresentation();
        return;
      }

      attemptsRemaining -= 1;
      if (!isEditorFocusedRef.current) editorRef.current?.focus();
      setTimeout(restoreFocus, 50);
    };
    requestAnimationFrame(restoreFocus);
  };

  const runPendingDismissalRestore = () => {
    if (!restorePendingRef.current) {
      return;
    }
    restorePendingRef.current = false;
    clearDismissRestoreTimer();
    if (isActiveRef.current) {
      return;
    }
    restoreEditorFocus();
  };

  const onDismissed = () => {
    isActiveRef.current = false;

    if (restoreTargetRef.current === null) {
      finishPresentation();
      return;
    }
    // Keep the card expanded during focus handoff; hardware keyboards cannot hide a collapse with keyboard travel.
    setPhase("restoring");
    restorePendingRef.current = true;
    clearDismissRestoreTimer();
    if (Date.now() - lastStackTransitionFinishedAtRef.current <= NATIVE_DISMISSAL_ECHO_WINDOW_MS) {
      runPendingDismissalRestore();
      return;
    }
    dismissRestoreTimerRef.current = setTimeout(() => {
      dismissRestoreTimerRef.current = null;
      runPendingDismissalRestore();
    }, SHEET_DISMISSAL_KEYBOARD_OVERLAP_MS);
  };

  const onStackTransitionsFinished = () => {
    lastStackTransitionFinishedAtRef.current = Date.now();
    runPendingDismissalRestore();
  };

  const onEditorFocusChange = (focused: boolean) => {
    // A user who dismisses the returning keyboard must not lose that tap to a focus retry.
    if (!focused && isEditorFocusedRef.current && phase === "restoring" && !isActiveRef.current) {
      finishPresentation();
    }
    isEditorFocusedRef.current = focused;
  };

  // Called when the composer unmounts: cancels a queued presentation frame, the
  // dismissal restore timer, and any focus-restore retries still in flight.
  const dispose = () => {
    onKeyboardHold(false);
    isActiveRef.current = false;
    openingIdRef.current += 1;
    focusRestoreIdRef.current += 1;
    restorePendingRef.current = false;
    clearDismissRestoreTimer();
  };

  return {
    isActive: phase === "opening" || phase === "visible",
    keepsComposerExpanded: phase !== "closed",
    isVisible: phase === "visible",
    openModels: () => open("models"),
    openReasoning: () => open("reasoning"),
    onEditorFocusChange,
    onDismissed,
    onStackTransitionsFinished,
    dispose,
  } as const;
}
