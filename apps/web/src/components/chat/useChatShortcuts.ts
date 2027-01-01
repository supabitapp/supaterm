import { resolveChatShortcutCommand } from "../../keybindings";
import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import { normalizeThreadSearchQuery } from "@supaterm/shared/String";
import { isEditableFocused } from "../../lib/editableFocus";
import { setThreadFindSelection } from "./threadFindStore";
import { useEffect, useEffectEvent, useRef } from "react";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import {
  findStepFromShortcut,
  isUseSelectionForFindShortcut,
  resolveShortcutCommand,
  type ShortcutMatchContext,
} from "../../keybindings";
import { isElementOfAnyWindow, useOwnerWindow } from "../../lib/ownerWindow";
import { useThreadSelectionStore } from "../../threadSelectionStore";
import { isTerminalCloseConfirmPending } from "../../lib/terminalCloseConfirm";
import {
  preventRepeatedTerminalCloseShortcut,
  preventTerminalCloseShortcut,
} from "../../lib/terminalCloseShortcut";
import { getTerminalFocusOwner, type TerminalFocusOwner } from "../../lib/terminalFocus";
import type { ComposerHandleRef } from "../../composerHandleContext";
import {
  type CommandInvocation,
  OPEN_LAYER_EXCEPT_THREAD_DETAILS,
  registerCommands,
} from "../../shortcuts/dispatcher";
import type { BranchToolbarHandle } from "../BranchToolbar";
import {
  ESCAPE_LAYER_SELECTOR,
  TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR,
  eventPathContainsSelector,
  isComposerBehindModal,
  shouldTypeToFocusComposer,
  threadFindTakesEscape,
} from "./composerFocusRedirect";
import { composerShortcutCommands, type ComposerShortcutAvailability } from "./composerShortcuts";

/**
 * Runs a command. Returning false lets the key event through untouched. Menu and
 * device commands run with `repeat: false`.
 */
export type ChatShortcutHandler = (context: {
  readonly repeat: boolean;
  /** The key press behind the command; null for menus and devices. */
  readonly event: KeyboardEvent | null;
  readonly terminalFocusOwner: TerminalFocusOwner | null;
}) => boolean | void;

export type ChatShortcutCommands = Partial<Record<KeybindingCommand, ChatShortcutHandler>>;

const OPEN_LAYER = `:is(${TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR}):not([data-slot="sheet-popup"])`;

// The code editor's search panel sits in a shadow root, so match it on the event path.
const FIND_BAR = '[role="search"], [data-search-panel]';

function selectedThreadFindQuery(doc: Document, threadKey: string): string {
  const selection = doc.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return "";
  // Both ends must be in this chat's timeline, even when the window also shows a side chat.
  const node = selection.getRangeAt(0).commonAncestorContainer;
  const element = isElementOfAnyWindow(node) ? node : node.parentElement;
  const viewport = element?.closest<HTMLElement>("[data-thread-find-key]");
  if (viewport?.dataset.threadFindKey !== threadKey || isEditableFocused(element)) return "";
  return normalizeThreadSearchQuery(selection.toString().replace(/[\r\n]+/g, " "));
}

interface ChatShortcutsInput {
  readonly threadFindKey?: string | null;
  readonly enabled: boolean;
  /** Whether this chat's pane receives window input; only one pane in a split does. */
  readonly isInputOwner: () => boolean;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly scriptKeybindings: ResolvedKeybindingsConfig;
  readonly getShortcutContext: (target: EventTarget | null) => ShortcutMatchContext & {
    readonly modelPickerOpen: boolean;
  };
  readonly threadFindActive: boolean;
  /** Takes type-to-focus keys and the composer and branch toolbar chords. */
  readonly composerRef: ComposerHandleRef;
  readonly branchToolbarRef: { readonly current: BranchToolbarHandle | null };
  readonly composerShortcutAvailability: ComposerShortcutAvailability;
  readonly closeThreadFind: () => void;
  readonly commands: ChatShortcutCommands;
  /** Handles commands not in `commands`, such as project scripts. */
  readonly fallback: (command: KeybindingCommand) => ChatShortcutHandler | undefined;
}

/**
 * The chat's commands, for keys, desktop menus and devices, plus Escape closing
 * thread find. The scopes register once; their effect events read the latest
 * input, so commands act on the current render without re-registering.
 */
export function useChatShortcuts(input: ChatShortcutsInput) {
  const view = useOwnerWindow();
  const findStepRef = useRef<((delta: 1 | -1) => void) | null>(null);
  const handleFindShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!event.metaKey && !event.ctrlKey) return false;
    const step = findStepFromShortcut(event);
    const target = isElementOfAnyWindow(event.target) ? event.target : null;
    if (step !== null && !input.threadFindActive) {
      // Other find bars (terminal, preview, Markdown, PDF) handle Mod+(Shift+)G before chat chords.
      return eventPathContainsSelector(event, FIND_BAR);
    }
    if (step === null && !isUseSelectionForFindShortcut(event)) return false;

    const doc = view.document;
    const context = input.getShortcutContext(event.target);
    const inBar = target?.closest("[data-thread-find-bar]");
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      context.terminalFocus ||
      context.previewFocus ||
      context.modelPickerOpen ||
      doc.querySelector(OPEN_LAYER) ||
      (!inBar &&
        eventPathContainsSelector(
          event,
          `${FIND_BAR}, [role="searchbox"], input[type="search"]`,
        )) ||
      (context.editableFocus && (step === null || (!inBar && !context.composerFocus)))
    ) {
      // Only step shortcuts must bypass the branch picker. Cmd+E can have a custom binding.
      return step !== null;
    }

    if (step !== null) {
      findStepRef.current?.(step);
    } else {
      if (!input.threadFindKey) return false;
      // Unfiltered, so commands handled by other listeners also keep the key.
      const boundCommand = resolveChatShortcutCommand(
        event,
        input.keybindings,
        input.scriptKeybindings,
        { context },
      );
      if (boundCommand !== null) return false;
      const query = selectedThreadFindQuery(doc, input.threadFindKey);
      if (!query) return false;
      setThreadFindSelection(input.threadFindKey, query);
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
  });
  const pendingStops = useRef(new WeakSet<KeyboardEvent>());
  const isLive = useEffectEvent(
    () => input.isInputOwner() && input.enabled && !isCommandPaletteOpen(view),
  );
  const isInputOwner = useEffectEvent(() => input.isInputOwner());
  const guardTerminalClose = useEffectEvent((event: KeyboardEvent) => {
    const { keybindings } = input;
    if (preventRepeatedTerminalCloseShortcut(event, keybindings)) {
      event.stopPropagation();
      return true;
    }
    if (isTerminalCloseConfirmPending(view) && preventTerminalCloseShortcut(event, keybindings)) {
      event.stopPropagation();
      return true;
    }
    return false;
  });
  const typeToFocusComposer = useEffectEvent((event: KeyboardEvent) => {
    if (!shouldTypeToFocusComposer(event)) return false;
    const context = input.getShortcutContext(event.target);
    if (
      (resolveShortcutCommand(event, input.keybindings, { context }) === "chat.citeSelection" &&
        view.document.querySelector('[data-assistant-cite-action="enabled"]') !== null) ||
      context.previewFocus ||
      context.terminalFocus ||
      context.modelPickerOpen ||
      input.composerRef.current?.insertTextAtEnd(event.key) !== true
    ) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
  });
  const runCommand = useEffectEvent((command: KeybindingCommand, invocation: CommandInvocation) => {
    const { event } = invocation;
    if (event?.key === "Escape") {
      if (input.threadFindActive) return false;
      if (command === "thread.stop") {
        if (
          view.document.querySelector(ESCAPE_LAYER_SELECTOR) ||
          input.getShortcutContext(event.target).modelPickerOpen
        )
          return false;
        if (!event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
          if (view === window && useThreadSelectionStore.getState().hasSelection()) return false;
          pendingStops.current.add(event);
          return false;
        }
      }
    }
    if (
      command === "chat.find" &&
      event &&
      view.document.querySelector(OPEN_LAYER_EXCEPT_THREAD_DETAILS)
    )
      return false;
    const fromComposer = composerShortcutCommands(
      input.composerRef,
      input.branchToolbarRef,
      input.composerShortcutAvailability,
    )[command];
    if (
      (fromComposer || command === "composer.cycleHost") &&
      isComposerBehindModal(view.document, { embedded: false })
    )
      return false;
    const run = input.commands[command] ?? fromComposer ?? input.fallback(command);
    if (!run) return false;
    const terminalFocusOwner = getTerminalFocusOwner(view.document.activeElement);
    const handled = run({ repeat: invocation.repeat, event: invocation.event, terminalFocusOwner });
    if (terminalFocusOwner && (command === "terminal.previous" || command === "terminal.next"))
      return true;
    return handled;
  });
  const readShortcutContext = useEffectEvent((event: KeyboardEvent) =>
    input.getShortcutContext(event.target),
  );
  const readKeybindings = useEffectEvent(() => input.keybindings);
  const readScriptKeybindings = useEffectEvent(() => input.scriptKeybindings);
  const handleEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return false;
    if (input.threadFindActive) {
      if (!threadFindTakesEscape(input.getShortcutContext(event.target))) return false;
      input.closeThreadFind();
    } else {
      if (!pendingStops.current.delete(event) || view.document.querySelector(ESCAPE_LAYER_SELECTOR))
        return false;
      const stop = input.commands["thread.stop"];
      const terminalFocusOwner = getTerminalFocusOwner(view.document.activeElement);
      if (!stop || stop({ event, repeat: event.repeat, terminalFocusOwner }) === false)
        return false;
    }
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers the chat's command scopes with the dispatcher for the component's lifetime
  useEffect(() => {
    // The newest scope runs first, so the terminal-close guard goes ahead of the commands.
    const disposers = [
      registerCommands((command, invocation) => runCommand(command, invocation), {
        capture: true,
        view,
        when: () => isLive(),
        context: (event) => readShortcutContext(event),
        keybindings: () => readKeybindings(),
        scriptKeybindings: () => readScriptKeybindings(),
        onKeyDown: (event) => handleFindShortcut(event) || typeToFocusComposer(event),
      }),
      registerCommands(
        {},
        {
          capture: true,
          view,
          when: () => isInputOwner(),
          onKeyDown: (event) => guardTerminalClose(event),
        },
      ),
      registerCommands(
        {},
        { view, when: () => isLive(), onKeyDown: (event) => handleEscape(event) },
      ),
    ];
    return () => {
      for (const dispose of disposers) dispose();
    };
  }, [view]);
  return findStepRef;
}
