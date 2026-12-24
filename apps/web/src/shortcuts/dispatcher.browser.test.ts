import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";

import { dismissContextMenu, showContextMenuFallback } from "../contextMenuFallback";
import {
  type CommandInvocation,
  dispatchMenuAction,
  hasCommandForKeyDown,
  registerCommands,
  runMainWindowCommand,
  registerMenuAction,
  runCommand,
} from "./dispatcher";

function bindings(entries: ReadonlyArray<[string, KeybindingCommand]>): ResolvedKeybindingsConfig {
  return entries.map(([key, command]) => ({
    command,
    shortcut: {
      key,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      modKey: false,
    },
  }));
}

const keybindings = () =>
  bindings([
    ["k", "chat.new"],
    ["j", "chat.newLocal"],
  ]);

function press(key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, cancelable: true, bubbles: true });
  window.dispatchEvent(event);
  return event;
}

describe("command dispatcher", () => {
  it("runs the newest scope's handler and nothing below it", () => {
    const global = vi.fn();
    const outer = vi.fn();
    const inner = vi.fn();
    using stack = new DisposableStack();
    stack.defer(registerCommands({ "chat.new": global }, { keybindings }));
    stack.defer(registerCommands({ "chat.new": outer }, { keybindings }));
    stack.defer(registerCommands({ "chat.new": inner }, { keybindings }));

    expect(press("k").defaultPrevented).toBe(true);

    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
    expect(global).not.toHaveBeenCalled();
  });

  it("falls through scopes that return false, skip the command, or fail their guard", () => {
    const global = vi.fn();
    const declined = vi.fn(() => false);
    const guarded = vi.fn();
    using stack = new DisposableStack();
    stack.defer(registerCommands({ "chat.new": global }, { keybindings }));
    stack.defer(registerCommands({ "chat.new": declined }, { keybindings }));
    stack.defer(registerCommands({ "chat.newLocal": vi.fn() }, { keybindings }));
    stack.defer(registerCommands({ "chat.new": guarded }, { keybindings, when: () => false }));

    press("k");

    expect(guarded).not.toHaveBeenCalled();
    expect(declined).toHaveBeenCalledOnce();
    expect(global).toHaveBeenCalledOnce();
  });

  it("stops once a handler prevents default, and unregisters on cleanup", () => {
    const lower = vi.fn();
    const upper = vi.fn(({ event }: CommandInvocation) => {
      event?.preventDefault();
      return false;
    });
    using stack = new DisposableStack();
    stack.defer(registerCommands({ "chat.new": lower }, { keybindings }));
    const unregisterUpper = registerCommands({ "chat.new": upper }, { keybindings });

    press("k");
    expect(lower).not.toHaveBeenCalled();

    unregisterUpper();
    press("k");
    expect(upper).toHaveBeenCalledOnce();
    expect(lower).toHaveBeenCalledOnce();
  });

  it("leaves keys typed into a shortcut recorder alone", () => {
    const command = vi.fn();
    using stack = new DisposableStack();
    stack.defer(registerCommands({ "chat.new": command }, { keybindings }));
    const recorder = document.createElement("input");
    recorder.dataset.keybindingCapture = "";
    document.body.append(recorder);
    stack.defer(() => recorder.remove());

    const event = new KeyboardEvent("keydown", { key: "k", cancelable: true, bubbles: true });
    recorder.dispatchEvent(event);

    expect(command).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("runs commands without a key through the same scopes and guards, capture scopes first", () => {
    const calls: Array<string> = [];
    let captureLive = false;
    using stack = new DisposableStack();
    stack.defer(
      registerCommands({ "chat.new": ({ source }) => void calls.push(`global:${source}`) }),
    );
    stack.defer(
      registerCommands(
        { "chat.new": ({ source }) => void calls.push(`capture:${source}`) },
        { capture: true, when: () => captureLive },
      ),
    );

    expect(runCommand("chat.new", "device")).toBe(true);
    captureLive = true;
    dispatchMenuAction("chat.new");

    expect(calls).toEqual(["global:device", "capture:menu"]);
    expect(runCommand("chat.newLocal", "device")).toBe(false);
  });

  it.each([{ key: "k", isComposing: true, keyCode: 75 }])(
    "leaves a composing keydown to the IME: %o",
    (composition) => {
      const command = vi.fn();
      using stack = new DisposableStack();
      stack.defer(registerCommands({ "chat.new": command }, { keybindings }));

      const event = new KeyboardEvent("keydown", {
        ...composition,
        cancelable: true,
        bubbles: true,
      });
      window.dispatchEvent(event);

      expect(command).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
      expect(hasCommandForKeyDown(event)).toBe(false);
    },
  );

  it("consumes a command chord pressed inside a confirmation without running its handler", () => {
    const command = vi.fn();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "alertdialog");
    const cancel = document.createElement("button");
    dialog.append(cancel);
    document.body.append(dialog);
    using stack = new DisposableStack();
    stack.defer(() => dialog.remove());
    stack.defer(registerCommands({ "chat.new": command }, { keybindings }));
    cancel.focus();

    const event = new KeyboardEvent("keydown", { key: "k", cancelable: true, bubbles: true });
    cancel.dispatchEvent(event);

    expect(command).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  const guarded: ReadonlyArray<[string, KeybindingCommand]> = [
    ["b", "rightPanel.toggle"],
    ["w", "rightPanel.close"],
    ["e", "rightPanel.toggleMaximized"],
    ["t", "terminal.toggle"],
    ["d", "thread.mark-done"],
    ["p", "thread.pin"],
    ["r", "thread.regenerateTitle"],
  ];
  const allGuarded: ReadonlySet<KeybindingCommand> = new Set(guarded.map(([, command]) => command));
  const viewBehindSheet: ReadonlySet<KeybindingCommand> = new Set(
    guarded.flatMap(([, command]) => (command.startsWith("rightPanel.") ? [] : [command])),
  );

  it.each([
    { layer: { "data-slot": "menu-popup", "data-open": "" }, blocked: allGuarded },
    { layer: { "data-slot": "dialog-popup", "data-open": "" }, blocked: allGuarded },
    { layer: { "data-slot": "media-dialog-popup", "data-open": "" }, blocked: allGuarded },
    { layer: { "data-slot": "menu-popup" }, blocked: new Set<KeybindingCommand>() },
    { layer: { "data-slot": "sheet-popup", "data-open": "" }, blocked: viewBehindSheet },
  ])("leaves the view behind an open layer alone: $layer", ({ layer, blocked }) => {
    const ran: KeybindingCommand[] = [];
    const element = document.createElement("div");
    for (const [name, value] of Object.entries(layer)) element.setAttribute(name, value);
    document.body.append(element);
    using stack = new DisposableStack();
    stack.defer(() => element.remove());
    const entries: ReadonlyArray<[string, KeybindingCommand]> = [...guarded, ["k", "chat.new"]];
    stack.defer(
      registerCommands(
        Object.fromEntries(entries.map(([, command]) => [command, () => void ran.push(command)])),
        { keybindings: () => bindings(entries) },
      ),
    );
    const expected = entries.flatMap(([, command]) => (blocked.has(command) ? [] : [command]));

    const pressed = entries.map(([key]) => press(key));
    expect(ran).toEqual(expected);
    expect(pressed.map((event) => event.defaultPrevented)).toEqual(
      entries.map(([, command]) => !blocked.has(command)),
    );

    ran.length = 0;
    const forwarded = entries.map(([, command]) => runCommand(command, "menu"));
    expect(ran).toEqual(expected);
    expect(forwarded).toEqual(entries.map(([, command]) => !blocked.has(command)));
  });

  it("leaves the right panel alone while a context menu is open", async () => {
    const toggle = vi.fn();
    using stack = new DisposableStack();
    stack.defer(
      registerCommands(
        { "rightPanel.toggle": toggle },
        { keybindings: () => bindings([["b", "rightPanel.toggle"]]) },
      ),
    );
    const menu = showContextMenuFallback([{ id: "close", label: "Close" }]);
    try {
      press("b");
      expect(toggle).not.toHaveBeenCalled();
    } finally {
      dismissContextMenu();
      await menu;
    }
  });

  it("gives a scope only the keys of its own window", () => {
    // A thread pop-out's composer registers after the main window's; it must not take their keys.
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const popout = frame.contentWindow as Window & typeof globalThis;
    const main = vi.fn();
    const other = vi.fn();
    using stack = new DisposableStack();
    stack.defer(() => frame.remove());
    stack.defer(registerCommands({ "chat.new": main }, { keybindings }));
    stack.defer(registerCommands({ "chat.new": other }, { keybindings, view: popout }));

    press("k");
    expect(main).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();

    popout.dispatchEvent(
      new popout.KeyboardEvent("keydown", { key: "k", cancelable: true, bubbles: true }),
    );
    expect(other).toHaveBeenCalledOnce();
    expect(main).toHaveBeenCalledOnce();

    expect(runCommand("chat.new", "menu")).toBe(true);
    expect(main).toHaveBeenCalledTimes(2);
    expect(other).toHaveBeenCalledOnce();
  });

  it("runs only the named main-window command for a key pressed in a pop-out", () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const popout = frame.contentWindow as Window & typeof globalThis;
    const main = vi.fn();
    const mainThread = vi.fn();
    const inPopout = vi.fn();
    using stack = new DisposableStack();
    stack.defer(() => frame.remove());
    stack.defer(
      registerCommands({ "chat.new": main, "thread.mark-done": mainThread }, { keybindings }),
    );
    stack.defer(registerCommands({ "chat.new": inPopout }, { keybindings, view: popout }));
    const event = new popout.KeyboardEvent("keydown", { key: "k", cancelable: true });

    const invocation = { source: "keyboard", event, repeat: false } as const;
    expect(runMainWindowCommand("chat.new", invocation)).toBe(true);
    expect(main).toHaveBeenCalledOnce();
    // Not the pop-out's own scope, and not a command of the main window's thread.
    expect(inPopout).not.toHaveBeenCalled();
    expect(mainThread).not.toHaveBeenCalled();
    expect(runMainWindowCommand("commandPalette.toggle", invocation)).toBe(false);
  });

  it("routes a menu action to its newest handler", () => {
    const older = vi.fn();
    const newer = vi.fn();
    using stack = new DisposableStack();
    stack.defer(registerMenuAction("test-action", older));
    const unregisterNewer = registerMenuAction("test-action", newer);

    dispatchMenuAction("test-action");
    unregisterNewer();
    dispatchMenuAction("test-action");

    expect(newer).toHaveBeenCalledOnce();
    expect(older).toHaveBeenCalledOnce();
  });
});
