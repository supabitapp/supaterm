import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@supaterm/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { dismissContextMenu, showContextMenuFallback } from "../contextMenuFallback";
import {
  type CommandInvocation,
  dispatchMenuAction,
  hasCommandForKeyDown,
  observeKeyDown,
  registerCommands,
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

  it("lets a scope claim raw keys before command lookup", () => {
    const onEscape = vi.fn((event: KeyboardEvent) => (event.key === "Escape" ? undefined : false));
    const command = vi.fn();
    using stack = new DisposableStack();
    stack.defer(registerCommands({ "chat.new": command }, { keybindings, onKeyDown: onEscape }));

    press("Escape");
    press("k");

    expect(onEscape).toHaveBeenCalledTimes(2);
    expect(command).toHaveBeenCalledOnce();
  });

  it("tells observers whether a scope consumed the key, after the scopes ran", () => {
    const calls: Array<string> = [];
    using stack = new DisposableStack();
    stack.defer(observeKeyDown((_event, consumed) => void calls.push(`observe:${consumed}`)));
    stack.defer(
      registerCommands({ "chat.new": () => void calls.push("command") }, { keybindings }),
    );

    press("k");
    const unconsumed = press("x");

    expect(calls).toEqual(["command", "observe:true", "observe:false"]);
    expect(unconsumed.defaultPrevented).toBe(false);
  });

  it.each([
    { key: "k", isComposing: true, keyCode: 75 },
    { key: "Process", code: "KeyK", isComposing: false, keyCode: 229 },
  ])("leaves a composing keydown to the IME: %o", (composition) => {
    const command = vi.fn();
    using stack = new DisposableStack();
    stack.defer(registerCommands({ "chat.new": command }, { keybindings }));

    const event = new KeyboardEvent("keydown", { ...composition, cancelable: true, bubbles: true });
    window.dispatchEvent(event);

    expect(command).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(hasCommandForKeyDown(event)).toBe(false);
  });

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

  it("lets unmodified Enter and Space activate a focused confirmation button without running app shortcuts", async () => {
    const command = vi.fn();
    const onClick = vi.fn();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "alertdialog");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.addEventListener("click", onClick);
    dialog.append(cancel);
    document.body.append(dialog);
    using stack = new DisposableStack();
    stack.defer(() => dialog.remove());
    stack.defer(
      registerCommands(
        { "commandPalette.toggle": command },
        {
          keybindings: () =>
            bindings([
              ["enter", "commandPalette.toggle"],
              [" ", "commandPalette.toggle"],
            ]),
        },
      ),
    );
    cancel.focus();

    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard(" ");

    expect(command).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("skips capture scopes for keydowns inside a keybinding recorder", () => {
    const command = vi.fn(({ event }: CommandInvocation) => {
      event?.preventDefault();
    });
    const recorder = document.createElement("div");
    recorder.setAttribute("data-keybinding-capture", "");
    const target = document.createElement("button");
    recorder.append(target);
    document.body.append(recorder);
    using stack = new DisposableStack();
    stack.defer(() => recorder.remove());
    stack.defer(registerCommands({ "chat.new": command }, { keybindings, capture: true }));

    const event = new KeyboardEvent("keydown", { key: "k", cancelable: true, bubbles: true });
    target.dispatchEvent(event);

    expect(command).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);

    press("k");
    expect(command).toHaveBeenCalledOnce();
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
