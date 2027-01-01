import { assert, describe, it } from "vite-plus/test";
import {
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
  mergeWithDefaultKeybindings,
} from "@supaterm/shared/keybindings";

import type {
  KeybindingCommand,
  KeybindingShortcut,
  KeybindingWhenNode,
  ResolvedKeybindingsConfig,
} from "@supaterm/contracts/keybindings";
import {
  findBarStepFromKey,
  findStepFromShortcut,
  formatShortcutLabel,
  isRichTextBoldShortcut,
  isRichTextFormattingShortcut,
  isTerminalFindShortcut,
  isTerminalNewShortcut,
  isTerminalSplitShortcut,
  resolveChatShortcutCommand,
  resolveShortcutCommand,
  shouldShowThreadJumpHintsForModifiers,
  shortcutHintForModifiers,
  shortcutContextForCommand,
  shortcutLabelForCommand,
  terminalNavigationShortcutData,
  type ShortcutEventLike,
} from "./keybindings";

function event(overrides: Partial<ShortcutEventLike> = {}): ShortcutEventLike {
  return {
    key: "j",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides,
  };
}

describe("terminal word navigation", () => {
  it.each(["Win32"])("leaves Ctrl+Arrow to the terminal encoder on %s", (platform) => {
    for (const key of ["ArrowLeft", "ArrowRight"]) {
      assert.equal(terminalNavigationShortcutData(event({ key, ctrlKey: true }), platform), null);
    }
  });

  it.each(["Win32", "MacIntel"])("preserves Alt+Arrow word navigation on %s", (platform) => {
    assert.equal(
      terminalNavigationShortcutData(event({ key: "ArrowLeft", altKey: true }), platform),
      "\u001bb",
    );
    assert.equal(
      terminalNavigationShortcutData(event({ key: "ArrowRight", altKey: true }), platform),
      "\u001bf",
    );
  });
});

function modShortcut(
  key: string,
  overrides: Partial<Omit<KeybindingShortcut, "key">> = {},
): KeybindingShortcut {
  return {
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    modKey: true,
    ...overrides,
  };
}

function whenIdentifier(name: string): KeybindingWhenNode {
  return { type: "identifier", name };
}

function whenNot(node: KeybindingWhenNode): KeybindingWhenNode {
  return { type: "not", node };
}

function whenAnd(left: KeybindingWhenNode, right: KeybindingWhenNode): KeybindingWhenNode {
  return { type: "and", left, right };
}

interface TestBinding {
  shortcut: KeybindingShortcut;
  command: KeybindingCommand;
  whenAst?: KeybindingWhenNode;
}

function compile(bindings: TestBinding[]): ResolvedKeybindingsConfig {
  return bindings.map((binding) => ({
    command: binding.command,
    shortcut: binding.shortcut,
    ...(binding.whenAst ? { whenAst: binding.whenAst } : {}),
  }));
}

const DEFAULT_BINDINGS = compile([
  { shortcut: modShortcut("b"), command: "sidebar.toggle" },
  { shortcut: modShortcut("j"), command: "terminal.toggle" },
  { shortcut: modShortcut("b", { altKey: true }), command: "rightPanel.toggle" },
  {
    shortcut: modShortcut("d"),
    command: "terminal.split",
    whenAst: whenIdentifier("terminalFocus"),
  },
  {
    shortcut: modShortcut("d", { shiftKey: true }),
    command: "terminal.splitVertical",
    whenAst: whenIdentifier("terminalFocus"),
  },
  {
    shortcut: modShortcut("n"),
    command: "terminal.new",
    whenAst: whenIdentifier("terminalFocus"),
  },
  {
    shortcut: modShortcut("w"),
    command: "terminal.close",
    whenAst: whenIdentifier("terminalFocus"),
  },
  {
    shortcut: modShortcut("w"),
    command: "rightPanel.close",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("d"),
    command: "diff.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("k"),
    command: "commandPalette.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("p"),
    command: "threadPicker.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("p", { shiftKey: true }),
    command: "filePicker.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("f", { shiftKey: true }),
    command: "projectSearch.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("."),
    command: "projectPicker.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("t", { altKey: true, shiftKey: true }),
    command: "themeEditor.toggle",
  },
  {
    shortcut: modShortcut("f"),
    command: "chat.find",
    whenAst: whenAnd(
      whenNot(whenIdentifier("terminalFocus")),
      whenNot(whenIdentifier("previewFocus")),
    ),
  },
  {
    shortcut: modShortcut("m", { shiftKey: true }),
    command: "modelPicker.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  { shortcut: modShortcut("o", { shiftKey: true }), command: "chat.new" },
  {
    shortcut: modShortcut("n"),
    command: "chat.newLocal",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  { shortcut: modShortcut("o"), command: "editor.openFavorite" },
  { shortcut: modShortcut("[", { shiftKey: true }), command: "thread.previous" },
  { shortcut: modShortcut("]", { shiftKey: true }), command: "thread.next" },
  {
    shortcut: modShortcut("c", { shiftKey: true }),
    command: "thread.copyReference",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("d", { shiftKey: true }),
    command: "thread.mark-done",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  { shortcut: modShortcut("1"), command: "thread.jump.1" },
  { shortcut: modShortcut("2"), command: "thread.jump.2" },
  { shortcut: modShortcut("3"), command: "thread.jump.3" },
  {
    shortcut: modShortcut("1"),
    command: "modelPicker.jump.1",
    whenAst: whenIdentifier("modelPickerOpen"),
  },
  {
    shortcut: modShortcut("2"),
    command: "modelPicker.jump.2",
    whenAst: whenIdentifier("modelPickerOpen"),
  },
  {
    shortcut: modShortcut("3"),
    command: "modelPicker.jump.3",
    whenAst: whenIdentifier("modelPickerOpen"),
  },
]);

describe("mark thread as done shortcut", () => {
  it("resolves outside the terminal", () => {
    assert.equal(
      resolveShortcutCommand(event({ key: "d", metaKey: true, shiftKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      }),
      "thread.mark-done",
    );
  });
});

describe("thread undo shortcut", () => {
  it("leaves native undo alone inside text fields and terminals", () => {
    assert.isNull(
      resolveShortcutCommand(event({ key: "z", ctrlKey: true }), DEFAULT_RESOLVED_KEYBINDINGS, {
        platform: "Win32",
        context: { editableFocus: true },
      }),
    );
    assert.isNull(
      resolveShortcutCommand(event({ key: "z", ctrlKey: true }), DEFAULT_RESOLVED_KEYBINDINGS, {
        platform: "Win32",
        context: { terminalFocus: true },
      }),
    );
  });
});

describe("split/new/close terminal shortcuts", () => {
  it("supports when expressions", () => {
    const keybindings = compile([
      {
        shortcut: modShortcut("\\"),
        command: "terminal.split",
        whenAst: whenAnd(whenIdentifier("terminalOpen"), whenNot(whenIdentifier("terminalFocus"))),
      },
      {
        shortcut: modShortcut("n", { shiftKey: true }),
        command: "terminal.new",
        whenAst: whenAnd(whenIdentifier("terminalOpen"), whenNot(whenIdentifier("terminalFocus"))),
      },
      { shortcut: modShortcut("j"), command: "terminal.toggle" },
    ]);
    assert.isTrue(
      isTerminalSplitShortcut(event({ key: "\\", ctrlKey: true }), keybindings, {
        platform: "Win32",
        context: { terminalOpen: true, terminalFocus: false },
      }),
    );
    assert.isFalse(
      isTerminalSplitShortcut(event({ key: "\\", ctrlKey: true }), keybindings, {
        platform: "Win32",
        context: { terminalOpen: false, terminalFocus: false },
      }),
    );
    assert.isTrue(
      isTerminalNewShortcut(event({ key: "n", ctrlKey: true, shiftKey: true }), keybindings, {
        platform: "Win32",
        context: { terminalOpen: true, terminalFocus: false },
      }),
    );
  });

  it("labels a context-only binding in the context its own rule requires", () => {
    const label = (
      command: KeybindingCommand,
      platform: string,
      composerRequiresModifier = false,
    ) =>
      shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, command, {
        platform,
        context: shortcutContextForCommand(DEFAULT_RESOLVED_KEYBINDINGS, command, {
          platform,
          context: { composerRequiresModifier },
        }),
      });
    assert.isNull(shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, "terminal.split", "Linux"));
    assert.strictEqual(label("terminal.split", "Linux"), "Ctrl+D");
    assert.strictEqual(label("diff.toggle", "Linux"), "Ctrl+D");
    assert.strictEqual(label("terminal.previous", "Linux"), "Ctrl+Alt+[");
    assert.strictEqual(label("terminal.previous", "MacIntel"), "\u21e7\u2318[");
    assert.strictEqual(label("usage.period.month", "MacIntel"), "\u2325\u23183");
    assert.strictEqual(label("composer.sendAlternate", "Linux", true), "Ctrl+Shift+Enter");
    // Platform identifiers keep their real values: web never gets the desktop-only jumps.
    assert.isNull(label("thread.jump.1", "Linux"));
  });
});

describe("thread navigation helpers", () => {
  it("omits the browser close key on web and preserves a rebound shortcut", () => {
    const options = { platform: "MacIntel", context: { isDesktop: false, isWeb: true } };
    assert.isNull(
      shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, "rightPanel.close", options),
    );
    assert.equal(
      shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, "pane.close", {
        platform: "MacIntel",
        context: { isDesktop: true, paneClosable: true },
      }),
      "⌘W",
    );
    assert.isNull(
      shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, "terminal.close", {
        platform: "Win32",
        context: { isDesktop: false, terminalFocus: true },
      }),
    );
    assert.isNull(shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, "chat.newLocal", options));
    const remapped = compileResolvedKeybindingsConfig([
      { command: "rightPanel.close", key: "alt+w" },
      { command: "rightPanel.close", key: "mod+w" },
    ]);
    assert.equal(shortcutLabelForCommand(remapped, "rightPanel.close", options), "⌥W");
  });
  it("reveals remapped pane shortcuts only while holding compatible modifiers", () => {
    const command = "pane.focus.1";
    const bindings = compileResolvedKeybindingsConfig([{ command, key: "mod+shift+1" }]);
    const hint = (keys: Partial<ShortcutEventLike>) =>
      shortcutHintForModifiers(event(keys), bindings, command, "MacIntel");
    assert.equal(hint({ metaKey: true }), "⇧⌘1");
    assert.equal(hint({ metaKey: true, shiftKey: true }), "⇧⌘1");
    assert.isNull(hint({ metaKey: true, altKey: true }));
    assert.isNull(hint({}));
  });

  it("keeps default thread jumps off the web so the browser can switch tabs", () => {
    const input = event({ key: "1", metaKey: true });
    assert.isNull(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform: "MacIntel",
        context: { isDesktop: false },
      }),
    );
    assert.strictEqual(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform: "MacIntel",
        context: { isDesktop: true },
      }),
      "thread.jump.1",
    );
    assert.isFalse(
      shouldShowThreadJumpHintsForModifiers(
        event({ metaKey: true }),
        DEFAULT_RESOLVED_KEYBINDINGS,
        {
          platform: "MacIntel",
          context: { isDesktop: false },
        },
      ),
    );
    assert.isTrue(
      shouldShowThreadJumpHintsForModifiers(
        event({ metaKey: true }),
        DEFAULT_RESOLVED_KEYBINDINGS,
        {
          platform: "MacIntel",
          context: { isDesktop: true },
        },
      ),
    );
  });
});

describe("bracket shortcuts on Japanese (JIS) keyboards", () => {
  // Chromium on a JIS keyboard reports the "[" key as code BracketRight and "]" as Backslash.
  const options = { platform: "MacIntel", context: { isDesktop: true } };

  // With Shift held off macOS the same JIS keys report "{" and "}"; Brazilian ABNT2 uses these codes too.
  it.each([
    ["MacIntel", "[", "BracketRight", true, "thread.previous"],
    ["MacIntel", "[", "BracketRight", false, "navigation.back"],
    ["Win32", "{", "BracketRight", true, "thread.previous"],
    ["Linux x86_64", "}", "Backslash", true, "thread.next"],
  ] as const)(
    "resolves %s Mod+%s at %s (Shift: %s) to %s",
    (platform, key, code, shiftKey, command) => {
      const mac = platform === "MacIntel";
      const input = event({ key, code, metaKey: mac, ctrlKey: !mac, shiftKey });
      assert.strictEqual(
        resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, { ...options, platform }),
        command,
      );
    },
  );
});

describe("model picker navigation helpers", () => {
  it("keeps default model jumps off the web even while the picker is open", () => {
    const input = event({ key: "3", metaKey: true });
    assert.isNull(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform: "MacIntel",
        context: { isDesktop: false, modelPickerOpen: true },
      }),
    );
    assert.strictEqual(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform: "MacIntel",
        context: { isDesktop: true, modelPickerOpen: true },
      }),
      "modelPicker.jump.3",
    );
    assert.strictEqual(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform: "MacIntel",
        context: { isDesktop: true, modelPickerOpen: false },
      }),
      "thread.jump.3",
    );
  });
});

describe.each(["project", "host", "branch"] as const)("%s picker default shortcuts", (picker) => {
  it.each([
    ["MacIntel", { metaKey: true }],
    ["Linux", { ctrlKey: true }],
  ])("scopes default jumps to the open desktop picker on %s", (platform, modifiers) => {
    const input = event({ key: "4", ...modifiers });
    assert.strictEqual(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform,
        context: { isDesktop: true, [`${picker}PickerOpen`]: true },
      }),
      `${picker}Picker.jump.4`,
    );
    assert.strictEqual(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform,
        context: { isDesktop: true, [`${picker}PickerOpen`]: false },
      }),
      "thread.jump.4",
    );
    assert.isNull(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform,
        context: { isDesktop: false, [`${picker}PickerOpen`]: true },
      }),
    );
  });
});

describe("chat/editor shortcuts", () => {
  it.each([
    ["MacIntel", { metaKey: true }],
    ["Linux", { ctrlKey: true }],
  ])("scopes No project to the open desktop project picker on %s", (platform, modifiers) => {
    const input = event({ key: "0", ...modifiers });
    assert.strictEqual(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform,
        context: { isDesktop: true, projectPickerOpen: true },
      }),
      "projectPicker.noProject",
    );
    assert.isNull(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform,
        context: { isDesktop: true, projectPickerOpen: false },
      }),
    );
    assert.isNull(
      resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
        platform,
        context: { isDesktop: false, projectPickerOpen: true },
      }),
    );
  });

  it("preserves a user-configured thread panel shortcut instead of its default", () => {
    const bindings = mergeWithDefaultKeybindings(
      compile([
        {
          shortcut: modShortcut("b", { altKey: true, shiftKey: true }),
          command: "threadPanel.toggle",
        },
      ]),
    );

    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: "b", metaKey: true, altKey: true, shiftKey: true }),
        bindings,
        { platform: "MacIntel" },
      ),
      "threadPanel.toggle",
    );
    assert.isNull(
      resolveShortcutCommand(event({ key: "b", metaKey: true, shiftKey: true }), bindings, {
        platform: "MacIntel",
      }),
    );
  });

  it("matches projectPicker.toggle shortcut outside terminal focus", () => {
    assert.strictEqual(
      resolveShortcutCommand(event({ key: ".", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      }),
      "projectPicker.toggle",
    );
    assert.notStrictEqual(
      resolveShortcutCommand(event({ key: ".", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: true },
      }),
      "projectPicker.toggle",
    );
  });
});

describe("cross-command precedence", () => {
  it("uses when + order so a later focused rule overrides a global rule", () => {
    const keybindings = compile([
      { shortcut: modShortcut("n"), command: "chat.new" },
      {
        shortcut: modShortcut("n"),
        command: "terminal.new",
        whenAst: whenIdentifier("terminalFocus"),
      },
    ]);

    assert.isTrue(
      isTerminalNewShortcut(event({ key: "n", metaKey: true }), keybindings, {
        platform: "MacIntel",
        context: { terminalFocus: true },
      }),
    );
    assert.strictEqual(
      resolveShortcutCommand(event({ key: "n", metaKey: true }), keybindings, {
        platform: "MacIntel",
        context: { terminalFocus: true },
      }),
      "terminal.new",
    );
    assert.isFalse(
      isTerminalNewShortcut(event({ key: "n", metaKey: true }), keybindings, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      }),
    );
    assert.strictEqual(
      resolveShortcutCommand(event({ key: "n", metaKey: true }), keybindings, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      }),
      "chat.new",
    );
  });
});

describe("resolveChatShortcutCommand", () => {
  it("runs the active environment's script shortcut instead of the primary environment's", () => {
    const primary = compile([{ shortcut: modShortcut("r"), command: "script.setup.run" }]);
    const active = compile([{ shortcut: modShortcut("t"), command: "script.setup.run" }]);

    assert.strictEqual(
      resolveChatShortcutCommand(event({ key: "t", ctrlKey: true }), primary, active, {
        platform: "Linux",
      }),
      "script.setup.run",
    );
    assert.isNull(
      resolveChatShortcutCommand(event({ key: "r", ctrlKey: true }), primary, active, {
        platform: "Linux",
      }),
    );
  });

  it("lets an app shortcut the caller ignores shadow a script bound to the same keys", () => {
    const primary = compile([{ shortcut: modShortcut("k"), command: "commandPalette.toggle" }]);
    const active = compile([{ shortcut: modShortcut("k"), command: "script.setup.run" }]);

    assert.strictEqual(
      resolveChatShortcutCommand(event({ key: "k", ctrlKey: true }), primary, active, {
        platform: "Linux",
        matchCommand: (command) => command === "script.setup.run",
      }),
      "commandPalette.toggle",
    );
  });

  it("keeps app shortcuts on the primary environment when the active environment remaps them", () => {
    const primary = compile([{ shortcut: modShortcut("j"), command: "terminal.toggle" }]);
    const active = compile([{ shortcut: modShortcut("t"), command: "terminal.toggle" }]);

    assert.strictEqual(
      resolveChatShortcutCommand(event({ key: "j", ctrlKey: true }), primary, active, {
        platform: "Linux",
      }),
      "terminal.toggle",
    );
    assert.isNull(
      resolveChatShortcutCommand(event({ key: "t", ctrlKey: true }), primary, active, {
        platform: "Linux",
      }),
    );
  });
});

describe("resolveShortcutCommand", () => {
  it.each(["MacIntel", "Win32", "Linux x86_64"])(
    "interrupts with Control+C and labels the tooltip on %s",
    (platform) => {
      assert.strictEqual(
        resolveShortcutCommand(event({ key: "c", ctrlKey: true }), DEFAULT_RESOLVED_KEYBINDINGS, {
          platform,
          context: { editableFocus: true, composerFocus: true },
        }),
        "thread.stop",
      );
      assert.strictEqual(
        shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, "thread.stop", { platform }),
        platform === "MacIntel" ? "⌃C" : "Ctrl+C",
      );
      assert.strictEqual(
        resolveShortcutCommand(event({ key: "c", metaKey: true }), DEFAULT_RESOLVED_KEYBINDINGS, {
          platform,
        }),
        null,
      );
    },
  );

  it.each(["terminalFocus", "previewFocus", "textSelected"])(
    "preserves Control+C when %s is true",
    (contextKey) => {
      assert.strictEqual(
        resolveShortcutCommand(event({ key: "c", ctrlKey: true }), DEFAULT_RESOLVED_KEYBINDINGS, {
          platform: "Win32",
          context: { [contextKey]: true },
        }),
        null,
      );
    },
  );

  it("uses a custom interrupt shortcut for both matching and its tooltip", () => {
    const keybindings = mergeWithDefaultKeybindings(
      compileResolvedKeybindingsConfig([{ key: "alt+escape", command: "thread.stop" }]),
    );
    assert.strictEqual(
      resolveShortcutCommand(event({ key: "c", ctrlKey: true }), keybindings, {
        platform: "Win32",
      }),
      null,
    );
    assert.strictEqual(
      resolveShortcutCommand(event({ key: "Escape", altKey: true }), keybindings, {
        platform: "Win32",
      }),
      "thread.stop",
    );
    assert.strictEqual(shortcutLabelForCommand(keybindings, "thread.stop", "Win32"), "Alt+Esc");
  });

  it("keeps the two effort shortcuts distinct on French AZERTY and Dvorak", () => {
    const resolve = (code: string, key: string) =>
      resolveShortcutCommand(
        event({ code, key, ctrlKey: true, shiftKey: true }),
        DEFAULT_RESOLVED_KEYBINDINGS,
        { platform: "MacIntel", context: { composerFocus: true, editableFocus: true } },
      );
    assert.equal(resolve("Comma", "."), "composer.decreaseEffort");
    assert.equal(resolve("Period", "/"), "composer.increaseEffort");
    assert.equal(resolve("KeyW", "<"), "composer.decreaseEffort");
    assert.equal(resolve("KeyE", ">"), "composer.increaseEffort");
  });

  it("matches punctuation shortcuts by physical key across keyboard layouts", () => {
    const keybindings = compile([
      { shortcut: modShortcut("'", { shiftKey: true }), command: "diff.toggle" },
    ]);

    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: "@", code: "Quote", metaKey: true, shiftKey: true }),
        keybindings,
        { platform: "MacIntel" },
      ),
      "diff.toggle",
    );
    assert.isNull(
      resolveShortcutCommand(
        event({ key: '"', code: "Digit2", metaKey: true, shiftKey: true }),
        keybindings,
        { platform: "MacIntel" },
      ),
    );
  });

  it("matches Option-modified letters using the physical key code on macOS", () => {
    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: "∫", code: "KeyB", metaKey: true, altKey: true }),
        DEFAULT_BINDINGS,
        { platform: "MacIntel" },
      ),
      "rightPanel.toggle",
    );
  });

  it("matches non-Latin layout letters using the physical key code", () => {
    const keybindings = compile([{ shortcut: modShortcut("d"), command: "diff.toggle" }]);

    assert.strictEqual(
      resolveShortcutCommand(event({ key: "в", code: "KeyD", metaKey: true }), keybindings, {
        platform: "MacIntel",
      }),
      "diff.toggle",
    );
  });

  it("ignores the physical key code when the layout types a different Latin letter", () => {
    const keybindings = compile([{ shortcut: modShortcut("d"), command: "diff.toggle" }]);

    assert.isNull(
      resolveShortcutCommand(event({ key: "a", code: "KeyD", metaKey: true }), keybindings, {
        platform: "MacIntel",
      }),
    );
    assert.strictEqual(
      resolveShortcutCommand(event({ key: "d", code: "KeyL", metaKey: true }), keybindings, {
        platform: "MacIntel",
      }),
      "diff.toggle",
    );
  });
});

describe("isRichTextBoldShortcut", () => {
  it("leaves the chord to the sidebar toggle when no text is selected", () => {
    const modB = event({ key: "b", metaKey: true });
    assert.isFalse(isRichTextBoldShortcut(modB, { isCollapsed: true }));
    assert.isFalse(isRichTextBoldShortcut(modB, null));
  });
});

describe("isRichTextFormattingShortcut", () => {
  it("lets app commands claim Mod+Shift+B and Mod+Shift+I before Tiptap's Mod-B and Mod-I", () => {
    assert.isTrue(isRichTextFormattingShortcut(event({ key: "B", metaKey: true, shiftKey: true })));
    assert.isTrue(isRichTextFormattingShortcut(event({ key: "I", ctrlKey: true, shiftKey: true })));
  });
});

describe("composer and pull request shortcuts", () => {
  it.each(["MacIntel", "Win32", "Linux"])(
    "forks with the default shortcut outside terminal focus on %s",
    (platform) => {
      const input = event({
        key: platform === "MacIntel" ? "ƒ" : "f",
        code: "KeyF",
        metaKey: platform === "MacIntel",
        ctrlKey: platform !== "MacIntel",
        altKey: true,
      });
      assert.strictEqual(
        resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, { platform }),
        "thread.fork",
      );
      assert.strictEqual(
        resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
          platform,
          context: { terminalFocus: true },
        }),
        null,
      );
      assert.strictEqual(
        shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, "thread.fork", { platform }),
        platform === "MacIntel" ? "⌥⌘F" : "Ctrl+Alt+F",
      );
    },
  );

  it("uses the customized fork shortcut for matching and hover labels", () => {
    const bindings = mergeWithDefaultKeybindings(
      compileResolvedKeybindingsConfig([
        { key: "mod+shift+y", command: "thread.fork", when: "!terminalFocus" },
      ]),
    );
    assert.strictEqual(
      resolveShortcutCommand(event({ key: "y", metaKey: true, shiftKey: true }), bindings, {
        platform: "MacIntel",
      }),
      "thread.fork",
    );
    assert.strictEqual(
      resolveShortcutCommand(event({ key: "f", metaKey: true, altKey: true }), bindings, {
        platform: "MacIntel",
      }),
      null,
    );
    assert.strictEqual(
      shortcutLabelForCommand(bindings, "thread.fork", { platform: "MacIntel" }),
      "⇧⌘Y",
    );
  });

  it.each(["MacIntel"])(
    "reserves the alternate send chord for the focused composer on %s",
    (platform) => {
      const modifier = {
        metaKey: platform === "MacIntel",
        ctrlKey: platform !== "MacIntel",
      };
      const shiftedEnter = event({ key: "Enter", shiftKey: true, ...modifier });
      for (const composerRequiresModifier of [false, true]) {
        const context = {
          composerFocus: true,
          turnRunning: true,
          composerRequiresModifier,
        };
        assert.strictEqual(
          resolveShortcutCommand(shiftedEnter, DEFAULT_RESOLVED_KEYBINDINGS, {
            platform,
            context,
          }),
          composerRequiresModifier ? "composer.sendAlternate" : "thread.steerQueuedMessage",
        );
        assert.strictEqual(
          shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, "composer.sendAlternate", {
            platform,
            context,
          }),
          formatShortcutLabel(
            modShortcut("enter", { shiftKey: composerRequiresModifier }),
            platform,
          ),
        );
        assert.strictEqual(
          resolveShortcutCommand(shiftedEnter, DEFAULT_RESOLVED_KEYBINDINGS, {
            platform,
            context: { ...context, composerFocus: false },
          }),
          "thread.steerQueuedMessage",
        );
        assert.strictEqual(
          resolveShortcutCommand(shiftedEnter, DEFAULT_RESOLVED_KEYBINDINGS, {
            platform,
            context: { ...context, turnRunning: false },
          }),
          composerRequiresModifier ? "composer.sendAndNextThread" : "thread.steerQueuedMessage",
        );
      }
    },
  );

  for (const platform of ["MacIntel", "Win32", "Linux"]) {
    it.each([
      ["thread.mark-done", "d", { shiftKey: true }],
      ["threadPicker.toggle", "p", {}],
      ["filePicker.toggle", "p", { shiftKey: true }],
      ["thread.pin", "p", { altKey: true }],
    ] as const)(`resolves %s on ${platform}`, (command, key, modifiers) => {
      assert.strictEqual(
        resolveShortcutCommand(
          event({
            key,
            ...modifiers,
            metaKey: platform === "MacIntel",
            ctrlKey: platform !== "MacIntel",
          }),
          DEFAULT_RESOLVED_KEYBINDINGS,
          { platform },
        ),
        command,
      );
    });
  }

  it.each(["MacIntel", "Win32", "Linux"])(
    "keeps mark Done and vertical terminal split separate on %s",
    (platform) => {
      const input = event({
        key: "D",
        shiftKey: true,
        metaKey: platform === "MacIntel",
        ctrlKey: platform !== "MacIntel",
      });
      assert.strictEqual(
        resolveShortcutCommand(input, DEFAULT_RESOLVED_KEYBINDINGS, {
          platform,
          context: { terminalFocus: true },
        }),
        "terminal.splitVertical",
      );
      assert.isNull(
        resolveShortcutCommand({ ...input, key: "S" }, DEFAULT_RESOLVED_KEYBINDINGS, {
          platform,
          context: { terminalFocus: false },
        }),
      );
    },
  );
  it("binds Ctrl+Enter to send the first queued message without hijacking other inputs", () => {
    const ctrlEnter = event({ key: "Enter", ctrlKey: true });
    const resolve = (platform: string, context: Record<string, boolean>) =>
      resolveShortcutCommand(ctrlEnter, DEFAULT_RESOLVED_KEYBINDINGS, { platform, context });

    assert.strictEqual(
      resolve("MacIntel", { composerFocus: true, editableFocus: true, composerEmpty: false }),
      "thread.steerQueuedMessage",
    );
    assert.isNull(resolve("MacIntel", { terminalFocus: true, composerEmpty: true }));
    for (const platform of ["MacIntel", "Win32", "Linux"]) {
      assert.isNull(resolve(platform, { editableFocus: true, composerFocus: false }));
    }
    for (const platform of ["Win32", "Linux"]) {
      assert.strictEqual(resolve(platform, { turnRunning: true }), "thread.steerQueuedMessage");
      assert.strictEqual(
        resolve(platform, {
          composerFocus: true,
          editableFocus: true,
          composerEmpty: true,
          turnRunning: true,
        }),
        "thread.steerQueuedMessage",
      );
      assert.strictEqual(
        resolve(platform, {
          composerFocus: true,
          editableFocus: true,
          composerEmpty: false,
          turnRunning: true,
        }),
        "composer.sendAlternate",
      );
      assert.strictEqual(
        resolve(platform, {
          composerFocus: true,
          editableFocus: true,
          composerEmpty: true,
          turnRunning: false,
        }),
        "thread.steerQueuedMessage",
      );
      assert.strictEqual(
        resolve(platform, {
          composerFocus: true,
          editableFocus: true,
          composerEmpty: false,
          turnRunning: false,
        }),
        "composer.sendAndNextThread",
      );
    }
  });

  const altEffortBindings = compileResolvedKeybindingsConfig([
    { key: "mod+alt+e", command: "composer.effort", when: "!terminalFocus" },
  ]);

  it("leaves AltGr text entry alone with a custom Alt binding", () => {
    for (const platform of ["Win32", "Linux"]) {
      const input = event({
        key: "€",
        code: "KeyE",
        ctrlKey: true,
        altKey: true,
        getModifierState: (key) => key === "AltGraph",
      });
      assert.isNull(resolveShortcutCommand(input, altEffortBindings, { platform }));
      assert.strictEqual(
        resolveShortcutCommand({ ...input, getModifierState: () => false }, altEffortBindings, {
          platform,
        }),
        "composer.effort",
      );
    }
  });

  it("reads context only once a binding the caller handles matches the key", () => {
    let reads = 0;
    const readContext = () => {
      reads += 1;
      return { composerFocus: true, editableFocus: true, composerRequiresModifier: true };
    };
    const options = { platform: "MacIntel", readContext };

    assert.isNull(
      resolveShortcutCommand(event({ key: "a" }), DEFAULT_RESOLVED_KEYBINDINGS, options),
    );
    assert.isNull(
      resolveShortcutCommand(event({ key: "k", metaKey: true }), DEFAULT_RESOLVED_KEYBINDINGS, {
        ...options,
        matchCommand: (command) => command === "sidebar.toggle",
      }),
    );
    assert.strictEqual(reads, 0);

    assert.strictEqual(
      resolveShortcutCommand(
        event({ key: "Enter", metaKey: true, shiftKey: true }),
        DEFAULT_RESOLVED_KEYBINDINGS,
        options,
      ),
      "composer.sendAndNextThread",
    );
    assert.isAbove(reads, 0);
  });
});

describe("findStepFromShortcut", () => {
  it("steps with Cmd+G on macOS and Ctrl+G elsewhere", () => {
    assert.strictEqual(findStepFromShortcut(event({ key: "g", metaKey: true }), "MacIntel"), 1);
    assert.strictEqual(
      findStepFromShortcut(event({ key: "G", metaKey: true, shiftKey: true }), "MacIntel"),
      -1,
    );
    assert.isNull(findStepFromShortcut(event({ key: "g", ctrlKey: true }), "MacIntel"));
    assert.strictEqual(findStepFromShortcut(event({ key: "g", ctrlKey: true }), "Win32"), 1);
    assert.isNull(findStepFromShortcut(event({ key: "g", metaKey: true }), "Win32"));
  });
});

describe("findBarStepFromKey", () => {
  it.each([
    [{}, 1],
    [{ shiftKey: true }, -1],
    [{ metaKey: true }, null],
    [{ ctrlKey: true }, null],
    [{ altKey: true }, null],
  ] as const)("handles Enter in the find input with %o", (modifiers, expected) => {
    const input = {} as HTMLInputElement;
    const key: Partial<KeyboardEvent> = { key: "Enter", target: input, ...modifiers };
    assert.strictEqual(findBarStepFromKey(key as KeyboardEvent, input), expected);
  });
});

describe("isTerminalFindShortcut", () => {
  it("opens with Ctrl+Shift+F at the F key on a non-Latin layout", () => {
    assert.isTrue(
      isTerminalFindShortcut(
        event({ key: "А", code: "KeyF", ctrlKey: true, shiftKey: true }),
        "Linux x86_64",
      ),
    );
  });
});
