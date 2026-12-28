import { mSource } from "gt-react";
import { assert, describe, expect, it } from "vite-plus/test";
import type { ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import {
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
  parseKeybindingShortcut,
} from "@supaterm/shared/keybindings";
import { resolveShortcutCommand } from "../../keybindings";
import type { MessageResolver } from "../../i18n/messages";

import {
  buildKeybindingRows,
  buildKeybindingCommandOptions,
  buildWhenVariableOptions,
  commandLabel,
  filterKeybindingRows,
  groupKeybindingRows,
  keybindingConflictLabels,
  keybindingFromKeyboardEvent,
  parseWhenExpressionDraft,
  shortcutToKeybindingInput,
  unknownWhenVariables,
  whenAstToExpression,
} from "./KeybindingsSettings.logic";

describe("KeybindingsSettings.logic", () => {
  it("groups rows by command area in page order and drops empty groups", () => {
    const groups = groupKeybindingRows(buildKeybindingRows(DEFAULT_RESOLVED_KEYBINDINGS));
    expect(groups.map((group) => group.title)).toEqual([
      "Navigation",
      "Threads",
      "Chat panes",
      "Composer",
      "Terminal",
      "Preview & diff",
      "Appearance",
      "Other",
    ]);
    const composer = groups.find((group) => group.id === "composer");
    expect(composer?.rows.map((row) => row.command)).toEqual(
      expect.arrayContaining(["composer.host", "modelPicker.toggle"]),
    );
    expect(
      groupKeybindingRows(
        filterKeybindingRows(buildKeybindingRows(DEFAULT_RESOLVED_KEYBINDINGS), "split"),
      ),
    ).toEqual([
      expect.objectContaining({ id: "panes" }),
      expect.objectContaining({ id: "terminal" }),
    ]);
  });

  it("finds a shortcut by the label its row shows", () => {
    const rows = buildKeybindingRows(
      compileResolvedKeybindingsConfig([
        { command: "commandPalette.toggle", key: "mod+k" },
        { command: "chat.new", key: "mod+shift+o" },
      ]),
      "Linux x86_64",
    );
    expect(
      filterKeybindingRows(rows, "Ctrl+K", undefined, "Linux x86_64").map((row) => row.command),
    ).toEqual(["commandPalette.toggle"]);
    expect(
      filterKeybindingRows(rows, "ctrl+shift+o", undefined, "Linux x86_64").map(
        (row) => row.command,
      ),
    ).toEqual(["chat.new"]);
  });

  it("finds disabled and never-bound shortcuts by their Unassigned label, not their hidden default", () => {
    const rows = buildKeybindingRows(
      compileResolvedKeybindingsConfig([
        { command: "commandPalette.toggle", key: "mod+k", when: "false" },
        { command: "preview.zoomIn", key: "mod++", when: "false" },
        // Not the default key, so this row still shows its shortcut and condition.
        { command: "chat.newLocal", key: "mod+alt+y", when: "false" },
        { command: "chat.new", key: "mod+shift+o" },
      ]),
      "Linux x86_64",
    );
    const commandsFor = (query: string) =>
      filterKeybindingRows(rows, query, undefined, "Linux x86_64").map((row) => row.command);

    const unassigned = filterKeybindingRows(rows, "unassigned", undefined, "Linux x86_64");
    expect(unassigned.map((row) => row.command)).toContain("commandPalette.toggle");
    expect(unassigned.some((row) => row.binding === null)).toBe(true);
    expect(unassigned.map((row) => row.command)).not.toContain("chat.new");

    expect(commandsFor("Ctrl+K")).toEqual([]);
    expect(commandsFor("+")).toEqual([]);
    expect(commandsFor("false")).toEqual(["chat.newLocal"]);
    expect(commandsFor("Command Palette: Toggle")).toEqual(["commandPalette.toggle"]);
  });

  it("finds shortcuts with no condition by their Always label", () => {
    const rows = buildKeybindingRows(
      compileResolvedKeybindingsConfig([
        { command: "commandPalette.toggle", key: "mod+k" },
        { command: "chat.new", key: "mod+shift+o", when: "terminalFocus" },
      ]),
      "Linux x86_64",
    );
    const always = filterKeybindingRows(rows, "always", undefined, "Linux x86_64");
    expect(always.map((row) => row.command)).toContain("commandPalette.toggle");
    expect(always.map((row) => row.command)).not.toContain("chat.new");
    expect(always.some((row) => row.isUnassigned)).toBe(false);
  });

  it("finds commands by the names on their buttons", () => {
    const rows = buildKeybindingRows(DEFAULT_RESOLVED_KEYBINDINGS);
    expect(filterKeybindingRows(rows, "New thread").map((row) => row.command)).toContain(
      "chat.newLocal",
    );
    expect(filterKeybindingRows(rows, "Search").map((row) => row.command)).toContain(
      "commandPalette.toggle",
    );
  });

  it("finds an accented label from an unaccented or decomposed query", () => {
    const rows = buildKeybindingRows(
      compileResolvedKeybindingsConfig([{ command: "chat.new", key: "mod+shift+o" }]),
      "Linux x86_64",
    );
    const french = ((message) =>
      mSource(message) === "Chat: New"
        ? "Créer une discussion"
        : mSource(message)) as MessageResolver;
    for (const query of ["creer", "Cre\u0301er"]) {
      expect(
        filterKeybindingRows(rows, query, french, "Linux x86_64").map((row) => row.command),
      ).toEqual(["chat.new"]);
    }
  });

  it("captures platform-specific mod shortcuts", () => {
    expect(
      keybindingFromKeyboardEvent(
        { key: "K", code: "KeyK", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true },
        "MacIntel",
      ),
    ).toBe("mod+shift+k");
    expect(
      keybindingFromKeyboardEvent(
        { key: "K", code: "KeyK", metaKey: false, ctrlKey: true, altKey: false, shiftKey: true },
        "Win32",
      ),
    ).toBe("mod+shift+k");
  });

  it("captures Insert like the other named keys", () => {
    expect(
      keybindingFromKeyboardEvent(
        {
          key: "Insert",
          code: "Insert",
          metaKey: false,
          ctrlKey: true,
          altKey: false,
          shiftKey: false,
        },
        "Linux x86_64",
        { layoutCharacter: true },
      ),
    ).toBe("mod+insert");
  });

  it("keeps recording after a modifier, a bare dead key or AltGr text input", () => {
    const released = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    const altGraph = { ...released, getModifierState: (key: string) => key === "AltGraph" };
    for (const { platform, ...pressed } of [
      { ...released, key: "Meta", code: "MetaLeft", metaKey: true, platform: "MacIntel" },
      { ...released, key: "Dead", code: "KeyE", platform: "MacIntel" },
      { ...altGraph, key: "Dead", code: "KeyE", ctrlKey: true, altKey: true, platform: "Win32" },
      { ...altGraph, key: "@", code: "KeyQ", ctrlKey: true, altKey: true, platform: "Win32" },
      { ...altGraph, key: "l", code: "KeyL", platform: "Linux" },
    ]) {
      expect(keybindingFromKeyboardEvent(pressed, platform)).toBeNull();
      expect(keybindingFromKeyboardEvent(pressed, platform, { layoutCharacter: true })).toBeNull();
    }
  });

  it.each([["@", "Digit2", "mod+shift+2"]])(
    "captures %s at %s by physical key",
    (key, code, expected) => {
      expect(
        keybindingFromKeyboardEvent(
          {
            key,
            code,
            metaKey: true,
            ctrlKey: false,
            altKey: false,
            shiftKey: true,
          },
          "MacIntel",
        ),
      ).toBe(expected);
    },
  );

  it("records layout punctuation while preserving physical Alt shortcuts; saved bindings still trigger", () => {
    for (const { key, code, metaKey = false, altKey = false, shiftKey, expected, defaultInput } of [
      { key: "#", code: "Backslash", shiftKey: false, expected: "#", defaultInput: "\\" },
      {
        key: "'",
        code: "Backslash",
        shiftKey: true,
        expected: "shift+'",
        defaultInput: "shift+\\",
      },
      {
        key: "¡",
        code: "Digit1",
        altKey: true,
        shiftKey: false,
        expected: "alt+1",
        defaultInput: "alt+1",
      },
      {
        key: "π",
        code: "KeyP",
        altKey: true,
        shiftKey: false,
        expected: "alt+p",
        defaultInput: "alt+p",
      },
      // Dvorak Option+L and AZERTY Option+A: not the US glyph at its US key.
      {
        key: "¬",
        code: "KeyP",
        altKey: true,
        shiftKey: false,
        expected: "alt+¬",
        defaultInput: "alt+¬",
      },
      {
        key: "æ",
        code: "KeyQ",
        altKey: true,
        shiftKey: false,
        expected: "alt+æ",
        defaultInput: "alt+æ",
      },
      {
        key: "Dead",
        code: "KeyE",
        metaKey: true,
        altKey: true,
        shiftKey: false,
        expected: "mod+alt+e",
        defaultInput: "mod+alt+e",
      },
      {
        key: "´",
        code: "KeyE",
        metaKey: true,
        altKey: true,
        shiftKey: false,
        expected: "mod+alt+e",
        defaultInput: "mod+alt+e",
      },
    ]) {
      const pressed = {
        key,
        code,
        metaKey,
        ctrlKey: false,
        altKey,
        shiftKey,
        getModifierState: (modifier: string) => altKey && modifier === "AltGraph",
      };
      expect(keybindingFromKeyboardEvent(pressed, "MacIntel")).toBe(defaultInput);
      const input = keybindingFromKeyboardEvent(pressed, "MacIntel", { layoutCharacter: true });
      expect(input).toBe(expected);
      assert(input);
      const shortcut = parseKeybindingShortcut(input);
      assert(shortcut);
      expect(
        resolveShortcutCommand(pressed, [{ command: "chat.new", shortcut }], {
          platform: "MacIntel",
        }),
      ).toBe("chat.new");
    }
  });

  describe("macOS Option+Space, which types a non-breaking space", () => {
    const pressed = {
      key: "\u00a0",
      code: "Space",
      metaKey: false,
      ctrlKey: false,
      altKey: true,
      shiftKey: false,
    };

    it("is captured as alt+space", () => {
      expect(keybindingFromKeyboardEvent(pressed, "MacIntel", { layoutCharacter: true })).toBe(
        "alt+space",
      );
    });

    it("runs an alt+space shortcut", () => {
      const shortcut = parseKeybindingShortcut("alt+space");
      assert(shortcut);
      expect(
        resolveShortcutCommand(pressed, [{ command: "chat.new", shortcut }], {
          platform: "MacIntel",
        }),
      ).toBe("chat.new");
    });
  });

  it("serializes shortcuts and when expressions for upserts", () => {
    expect(
      shortcutToKeybindingInput({
        key: " ",
        modKey: true,
        metaKey: false,
        ctrlKey: false,
        altKey: true,
        shiftKey: false,
      }),
    ).toBe("mod+alt+space");

    expect(
      whenAstToExpression({
        type: "and",
        left: { type: "identifier", name: "editorFocus" },
        right: {
          type: "not",
          node: { type: "identifier", name: "terminalFocus" },
        },
      }),
    ).toBe("editorFocus && !terminalFocus");

    expect(parseWhenExpressionDraft("editorFocus && (!terminalFocus || modelPickerOpen)")).toEqual({
      ok: true,
      value: {
        type: "and",
        left: { type: "identifier", name: "editorFocus" },
        right: {
          type: "or",
          left: {
            type: "not",
            node: { type: "identifier", name: "terminalFocus" },
          },
          right: { type: "identifier", name: "modelPickerOpen" },
        },
      },
    });
    for (const [expression, condition] of [
      ["previewOpen && !previewFocus", "previewOpen"],
      ["composerFocus && turnRunning && composerEmpty", "composerEmpty"],
    ] as const) {
      const draft = parseWhenExpressionDraft(expression);
      assert(draft.ok);
      expect(unknownWhenVariables(draft.value)).toEqual([]);
      expect(buildWhenVariableOptions()).toContain(condition);
    }
    expect(parseWhenExpressionDraft("editorFocus &&")).toEqual({
      ok: false,
      message: "Use variables with !, &&, ||, and parentheses.",
    });

    expect(parseWhenExpressionDraft("!(terminalFocus || modelPickerOpen)")).toEqual({
      ok: true,
      value: {
        type: "not",
        node: {
          type: "or",
          left: { type: "identifier", name: "terminalFocus" },
          right: { type: "identifier", name: "modelPickerOpen" },
        },
      },
    });
  });

  it("formats static and project script command labels", () => {
    expect(commandLabel("commandPalette.toggle")).toBe("Search");
    expect(commandLabel("themeEditor.toggle")).toBe("Theme Editor: Toggle");
    expect(commandLabel("view.reopenClosed")).toBe("Reopen Closed Tab or Pane");
    expect(commandLabel("preview.focusUrl")).toBe("Preview: Focus URL");
    expect(commandLabel("script.setup-db.run")).toBe("Run Script: Setup Db");
  });

  it("builds command options from all static commands and resolved project bindings", () => {
    const options = buildKeybindingCommandOptions([
      {
        command: "script.setup-db.run",
        shortcut: {
          key: "r",
          modKey: true,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
      },
    ] satisfies ResolvedKeybindingsConfig);

    expect(options).toEqual(
      expect.arrayContaining([
        "chat.new",
        "threadPanel.toggle",
        "rightPanel.toggleMaximized",
        "composer.cycleHost",
        "thread.stop",
        "usage.open",
        "script.setup-db.run",
      ]),
    );
    expect(
      DEFAULT_RESOLVED_KEYBINDINGS.some((binding) => binding.command === "composer.cycleHost"),
    ).toBe(false);
  });

  it("marks the new-thread shortcuts as default", () => {
    const rows = buildKeybindingRows([
      {
        command: "chat.newLocal",
        shortcut: {
          key: "n",
          modKey: true,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
        whenAst: {
          type: "not",
          node: { type: "identifier", name: "terminalFocus" },
        },
      },
      {
        command: "chat.new",
        shortcut: {
          key: "o",
          modKey: true,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: true,
        },
        whenAst: {
          type: "not",
          node: { type: "identifier", name: "terminalFocus" },
        },
      },
    ] satisfies ResolvedKeybindingsConfig);

    expect(
      rows.flatMap((row) =>
        row.command === "chat.new" || row.command === "chat.newLocal" ? [row.source] : [],
      ),
    ).toEqual(["Default", "Default"]);
  });

  it("reports conflicting shortcuts that share an active when context", () => {
    const config = [
      {
        command: "chat.new",
        shortcut: {
          key: "n",
          modKey: true,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
        whenAst: {
          type: "not",
          node: { type: "identifier", name: "terminalFocus" },
        },
      },
      {
        command: "chat.newLocal",
        shortcut: {
          key: "n",
          modKey: true,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
        whenAst: {
          type: "not",
          node: { type: "identifier", name: "terminalFocus" },
        },
      },
    ] as const satisfies ResolvedKeybindingsConfig;
    const rows = buildKeybindingRows(config);
    const chatNew = rows.find((row) => row.command === "chat.new");

    expect(chatNew?.conflicts).toEqual(["New thread"]);
    const disabledRows = buildKeybindingRows([
      config[0],
      { ...config[1], whenAst: { type: "identifier", name: "false" } },
    ]);
    expect(disabledRows.find((row) => row.when === "false")?.previewLabels).toEqual([]);
    expect(disabledRows.flatMap((row) => row.conflicts)).toEqual([]);

    expect(
      keybindingConflictLabels(rows, {
        rowId: chatNew?.id ?? "",
        key: "mod+n",
        when: "",
      }),
    ).toEqual(["New thread"]);
  });
});
