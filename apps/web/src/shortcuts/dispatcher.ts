import { KeybindingCommand, type ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import * as Schema from "effect/Schema";

import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "../components/chat/composerFocusRedirect";
import { isContextMenuOpen } from "../contextMenuFallback";
import {
  resolveChatShortcutCommand,
  resolveShortcutCommand,
  type ShortcutMatchContext,
} from "../keybindings";
import { isEditableFocused } from "../lib/editableFocus";
import { eventDocument } from "../lib/ownerWindow";
import { isPreviewFocused } from "../lib/previewFocus";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryServerKeybindingsAtom } from "../state/server";

export interface CommandInvocation {
  /** `menu` includes keys a focused desktop browser forwards; `device` is hardware like Codex Micro. */
  readonly source: "keyboard" | "menu" | "device";
  /** The key press behind a keyboard command. */
  readonly event: KeyboardEvent | null;
  readonly repeat: boolean;
}

/** Return `false` to let the next scope have the command; a key that ran one is consumed. */
export type CommandHandler = (invocation: CommandInvocation) => boolean | void;

export type CommandHandlers = Partial<Record<KeybindingCommand, CommandHandler>>;

/** Runs any command a scope owns, returning `false` for the rest; for sets that change, such as project scripts. */
type CommandRunner = (command: KeybindingCommand, invocation: CommandInvocation) => boolean | void;

export interface CommandScopeOptions {
  /**
   * The window whose keys the scope hears, this page's by default. A thread pop-out's chat is
   * drawn in another window, which gets its own keys.
   */
  readonly view?: Window | undefined;
  /** Read when a key or command arrives; a scope whose guard fails is skipped. */
  readonly when?: () => boolean;
  /** When-clause context the dispatcher cannot know (terminalOpen, previewOpen), read at event time. */
  readonly context?: (event: KeyboardEvent) => Partial<ShortcutMatchContext>;
  readonly available?: (command: KeybindingCommand) => boolean;
  readonly keybindings?: () => ResolvedKeybindingsConfig;
  /** Project script bindings; a key resolves to a script command only through these. */
  readonly scriptKeybindings?: () => ResolvedKeybindingsConfig;
  /**
   * For keys that are not keybinding commands (Escape, "/"); runs before command lookup.
   * Return `false` to let the scope look the key up as a command.
   */
  readonly onKeyDown?: (event: KeyboardEvent) => boolean | void;
  /**
   * Run in the capture phase, ahead of focused widgets that consume the key
   * themselves (the terminal encodes Ctrl+Shift+T and stops propagation).
   */
  readonly capture?: boolean;
}

interface CommandScope {
  readonly run: CommandRunner;
  readonly owns: (command: KeybindingCommand) => boolean;
  readonly options: CommandScopeOptions;
}

type KeyObserver = (event: KeyboardEvent, consumed: boolean) => void;

interface KeyObserverScope {
  readonly observe: KeyObserver;
  readonly options: Pick<CommandScopeOptions, "view">;
}

// Within each list the newest scope wins.
const globalScopes: CommandScope[] = [];
const captureScopes: CommandScope[] = [];
const observerScopes: KeyObserverScope[] = [];

const hears = (scope: { readonly options: Pick<CommandScopeOptions, "view"> }, view: Window) =>
  (scope.options.view ?? window) === view;

const isKeybindingCommand = Schema.is(KeybindingCommand);

function readFocusContext(event: KeyboardEvent): Partial<ShortcutMatchContext> {
  const doc = eventDocument(event);
  return {
    terminalFocus: isTerminalFocused(doc),
    previewFocus: isPreviewFocused(doc),
    editableFocus: isEditableFocused(event.target),
    modelPickerOpen: isModelPickerOpen(doc),
  };
}

function isLive(scope: CommandScope): boolean {
  return scope.options.when?.() ?? true;
}

function resolveKeyCommand(scope: CommandScope, event: KeyboardEvent): KeybindingCommand | null {
  if (event.isComposing || event.keyCode === 229) return null;
  const { options } = scope;
  const keybindings = options.keybindings?.() ?? appAtomRegistry.get(primaryServerKeybindingsAtom);
  const match = {
    matchCommand: (command: KeybindingCommand) =>
      scope.owns(command) && options.available?.(command) !== false,
    readContext: () => ({ ...readFocusContext(event), ...options.context?.(event) }),
  };
  return options.scriptKeybindings
    ? resolveChatShortcutCommand(event, keybindings, options.scriptKeybindings(), match)
    : resolveShortcutCommand(event, keybindings, match);
}

function blockConfirmationShortcut(event: KeyboardEvent): boolean {
  const { target } = event;
  if (!(target instanceof Element) || !target.closest('[role="alertdialog"]')) return false;
  const activatesButton =
    target instanceof HTMLButtonElement &&
    !(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) &&
    (event.key === "Enter" || event.key === " ");
  if (!activatesButton) event.preventDefault();
  return true;
}

const BLOCKED_BY_OPEN_LAYER: ReadonlySet<KeybindingCommand> = new Set([
  "rightPanel.close",
  "rightPanel.toggle",
  "rightPanel.toggleMaximized",
  "terminal.toggle",
  "diff.toggle",
  "threadPanel.toggle",
  "thread.mark-done",
  "thread.toggleRead",
  "thread.pin",
  "thread.popout",
  "thread.regenerateTitle",
]);
// The narrow right panel renders as a sheet-popup, so it must not block closing or toggling itself.
const RIGHT_PANEL_LAYER_SELECTOR = `:is(${TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR}):not([data-slot="sheet-popup"])`;
export const OPEN_LAYER_EXCEPT_THREAD_DETAILS = `${RIGHT_PANEL_LAYER_SELECTOR}:not([data-slot="popover-popup"][data-workspace-area="details"])`;

const OPEN_MODAL_LAYER_SELECTOR =
  ':is([data-slot="dialog-popup"], [data-slot="media-dialog-popup"], [data-slot="alert-dialog-popup"], [data-slot="command-dialog-popup"], [data-slot="sheet-popup"], [data-slot="sidebar"][data-mobile="true"]):is([data-open],[data-ending-style])';

/** A dialog, sheet or context menu covers the view, unlike a menu or popover it may own. */
export function isModalLayerOpen(view: Window = window): boolean {
  return isContextMenuOpen() || view.document.querySelector(OPEN_MODAL_LAYER_SELECTOR) !== null;
}

function isBlockedByOpenLayer(command: KeybindingCommand, view: Window): boolean {
  if (!BLOCKED_BY_OPEN_LAYER.has(command)) return false;
  if (isContextMenuOpen()) return true;
  const layer =
    command === "threadPanel.toggle"
      ? OPEN_LAYER_EXCEPT_THREAD_DETAILS
      : command === "rightPanel.close" ||
          command === "rightPanel.toggle" ||
          command === "rightPanel.toggleMaximized" ||
          command === "diff.toggle"
        ? RIGHT_PANEL_LAYER_SELECTOR
        : TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR;
  return view.document.querySelector(layer) !== null;
}

function runKeyScope(scope: CommandScope, event: KeyboardEvent, view: Window): boolean {
  if (!isLive(scope)) return false;
  if (scope.options.onKeyDown && scope.options.onKeyDown(event) !== false) return true;
  const command = resolveKeyCommand(scope, event);
  if (command === null) return false;
  if (blockConfirmationShortcut(event)) return true;
  if (isBlockedByOpenLayer(command, view)) return false;
  if (scope.run(command, { source: "keyboard", event, repeat: event.repeat }) === false) {
    return false;
  }
  event.preventDefault();
  event.stopPropagation();
  return true;
}

// Keys typed into a shortcut recorder are being recorded, not run.
function isKeybindingCaptureTarget(event: KeyboardEvent): boolean {
  return (
    event.target instanceof Element && event.target.closest("[data-keybinding-capture]") !== null
  );
}

/**
 * Whether a bubble-phase command is bound to this keydown, for widgets that would otherwise
 * consume it. Capture scopes have already run (and declined) by the time a widget sees it.
 */
export function hasCommandForKeyDown(event: KeyboardEvent): boolean {
  const view = event.view ?? window;
  return globalScopes.some((scope) => {
    if (!hears(scope, view) || !isLive(scope)) return false;
    const command = resolveKeyCommand(scope, event);
    return command !== null && scope.owns(command);
  });
}

function runKeyScopes(
  scopes: readonly CommandScope[],
  event: KeyboardEvent,
  view: Window,
): boolean {
  if (isKeybindingCaptureTarget(event)) return false;
  for (let index = scopes.length - 1; index >= 0; index -= 1) {
    if (event.defaultPrevented) return true;
    const scope = scopes[index];
    if (scope && hears(scope, view) && runKeyScope(scope, event, view)) return true;
  }
  return false;
}

function commandView(): Window {
  for (const scope of [...captureScopes, ...globalScopes]) {
    const view = scope.options.view;
    if (view !== undefined && view !== window && view.document.hasFocus()) return view;
  }
  return window;
}

/**
 * Runs a command without a key press, for menu and device input. Capture
 * scopes go first, as they would for the key. Returns whether a scope ran it.
 */
export function runCommand(
  command: KeybindingCommand,
  source: Exclude<CommandInvocation["source"], "keyboard">,
): boolean {
  const view = commandView();
  if (isBlockedByOpenLayer(command, view)) return false;
  for (const scopes of [captureScopes, globalScopes]) {
    for (let index = scopes.length - 1; index >= 0; index -= 1) {
      const scope = scopes[index];
      if (!scope || !hears(scope, view) || !isLive(scope)) continue;
      if (scope.run(command, { source, event: null, repeat: false }) !== false) return true;
    }
  }
  return false;
}

function dispatchCaptureKeyDown(event: KeyboardEvent, view: Window): void {
  runKeyScopes(captureScopes, event, view);
}

function dispatchKeyDown(event: KeyboardEvent, view: Window): void {
  const consumed = runKeyScopes(globalScopes, event, view) || event.defaultPrevented;
  for (const scope of observerScopes.slice()) {
    if (hears(scope, view)) scope.observe(event, consumed);
  }
}

type MenuActionHandler = () => void;
const menuActionHandlers = new Map<string, MenuActionHandler[]>();

/** Desktop menu actions; one named after a keybinding command runs that command. */
export function dispatchMenuAction(action: string): void {
  const handler = menuActionHandlers.get(action)?.at(-1);
  if (handler) handler();
  else if (isKeybindingCommand(action)) runCommand(action, "menu");
}

const keydownWindows = new WeakSet<Window>();
let menuActionInstalled = false;
function ensureListeners(view: Window | undefined) {
  if (typeof window === "undefined") return;
  const target = view ?? window;
  if (!keydownWindows.has(target)) {
    keydownWindows.add(target);
    target.addEventListener("keydown", (event) => dispatchCaptureKeyDown(event, target), true);
    target.addEventListener("keydown", (event) => dispatchKeyDown(event, target));
  }
  const bridge = window.desktopBridge;
  if (menuActionInstalled || typeof bridge?.onMenuAction !== "function") return;
  menuActionInstalled = true;
  bridge.onMenuAction(dispatchMenuAction);
}

function pushScope<T>(list: T[], scope: T, view?: Window): () => void {
  ensureListeners(view);
  list.push(scope);
  return () => {
    const index = list.lastIndexOf(scope);
    if (index !== -1) list.splice(index, 1);
  };
}

/** Commands for keys, menus and devices; the handlers and their guard are registered once. */
export function registerCommands(
  commands: CommandHandlers,
  options?: CommandScopeOptions,
): () => void;
/** A runner owns every command, so it runs ahead of widgets that ask which keys are bound. */
export function registerCommands(
  commands: CommandRunner,
  options: CommandScopeOptions & { readonly capture: true },
): () => void;
export function registerCommands(
  commands: CommandHandlers | CommandRunner,
  options: CommandScopeOptions = {},
): () => void {
  const scopes = options.capture ? captureScopes : globalScopes;
  if (typeof commands === "function") {
    return pushScope(scopes, { run: commands, owns: () => true, options }, options.view);
  }
  return pushScope(
    scopes,
    {
      run: (command, invocation) => {
        const handler = commands[command];
        return handler ? handler(invocation) : false;
      },
      owns: (command) => commands[command] !== undefined,
      options,
    },
    options.view,
  );
}

export function runMainWindowCommand(
  command: KeybindingCommand,
  invocation: CommandInvocation,
): boolean {
  for (let index = globalScopes.length - 1; index >= 0; index -= 1) {
    const scope = globalScopes[index];
    if (!scope || scope.options.view !== undefined || !scope.owns(command) || !isLive(scope))
      continue;
    if (scope.run(command, invocation) !== false) return true;
  }
  return false;
}

/**
 * Hears every bubbling keydown in `view` after the scopes ran, with whether one of them (or the
 * page) consumed it, and never consumes it. For listeners that react to keys other scopes may
 * also handle, such as scroll keys.
 */
export function observeKeyDown(observe: KeyObserver, view?: Window): () => void {
  return pushScope(observerScopes, { observe, options: { view } }, view);
}

/** Desktop menu actions that are not keybinding commands; the newest handler for an action wins. */
export function registerMenuAction(action: string, handler: MenuActionHandler): () => void {
  const handlers = menuActionHandlers.get(action) ?? [];
  menuActionHandlers.set(action, handlers);
  return pushScope(handlers, handler);
}
