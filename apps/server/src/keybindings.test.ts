import {
  KeybindingCommand,
  KeybindingRule,
  KeybindingsConfig,
  STATIC_KEYBINDING_COMMANDS,
} from "@supaterm/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { assertFailure } from "@effect/vitest/utils";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ServerConfig from "./config.ts";
import * as Keybindings from "./keybindings.ts";
import * as SharedKeybindings from "@supaterm/shared/keybindings";
import { KeybindingsConfigError, MAX_KEYBINDINGS_COUNT } from "@supaterm/contracts";

const KeybindingsConfigJson = Schema.fromJsonString(KeybindingsConfig);
const encodeKeybindingsConfigJson = Schema.encodeEffect(KeybindingsConfigJson);
const decodeKeybindingsConfigJson = Schema.decodeUnknownEffect(KeybindingsConfigJson);
const decodeKeybindingRuleExit = Schema.decodeUnknownExit(KeybindingRule);
const layerKeybindings = () => {
  return Keybindings.layer.pipe(
    Layer.provideMerge(
      Layer.fresh(
        ServerConfig.layerTest(process.cwd(), {
          prefix: "supaterm-keybindings-test-",
        }),
      ),
    ),
  );
};

const RELEASED_KEYBINDING_COMMANDS: ReadonlyArray<string> = [
  "appearance.cycle",
  "automations.open",
  "branchPicker.jump.1",
  "branchPicker.jump.2",
  "branchPicker.jump.3",
  "branchPicker.jump.4",
  "branchPicker.jump.5",
  "branchPicker.jump.6",
  "branchPicker.jump.7",
  "branchPicker.jump.8",
  "branchPicker.jump.9",
  "chat.find",
  "chat.new",
  "chat.newLocal",
  "chat.newWithoutProject",
  "commandPalette.toggle",
  "composer.branch",
  "composer.cycleHost",
  "composer.decreaseEffort",
  "composer.dictation",
  "composer.effort",
  "composer.host",
  "composer.increaseEffort",
  "composer.mode",
  "composer.previousWorktree",
  "composer.sendAlternate",
  "composer.sendAndNewThread",
  "composer.sendBackground",
  "composer.stash",
  "composer.submit",
  "composer.toggleFastMode",
  "composer.voice",
  "composer.workspace",
  "conversation.nextTurn",
  "conversation.previousTurn",
  "conversation.scrollDown",
  "conversation.scrollToEnd",
  "conversation.scrollUp",
  "diff.toggle",
  "editor.openFavorite",
  "filePicker.toggle",
  "hostPicker.jump.1",
  "hostPicker.jump.2",
  "hostPicker.jump.3",
  "hostPicker.jump.4",
  "hostPicker.jump.5",
  "hostPicker.jump.6",
  "hostPicker.jump.7",
  "hostPicker.jump.8",
  "hostPicker.jump.9",
  "modelPicker.jump.1",
  "modelPicker.jump.2",
  "modelPicker.jump.3",
  "modelPicker.jump.4",
  "modelPicker.jump.5",
  "modelPicker.jump.6",
  "modelPicker.jump.7",
  "modelPicker.jump.8",
  "modelPicker.jump.9",
  "modelPicker.nextProvider",
  "modelPicker.previousProvider",
  "modelPicker.toggle",
  "navigation.back",
  "navigation.forward",
  "pane.close",
  "pane.closeOthers",
  "pane.focus.1",
  "pane.focus.2",
  "pane.focus.3",
  "pane.focus.4",
  "pane.focusNext",
  "pane.focusPrevious",
  "pane.splitDown",
  "pane.splitRight",
  "preview.find",
  "preview.focusUrl",
  "preview.refresh",
  "preview.resetZoom",
  "preview.toggle",
  "preview.zoomIn",
  "preview.zoomOut",
  "projectPicker.jump.1",
  "projectPicker.jump.2",
  "projectPicker.jump.3",
  "projectPicker.jump.4",
  "projectPicker.jump.5",
  "projectPicker.jump.6",
  "projectPicker.jump.7",
  "projectPicker.jump.8",
  "projectPicker.jump.9",
  "projectPicker.noProject",
  "projectPicker.toggle",
  "projectSearch.toggle",
  "pullRequest.copyNumber",
  "rightPanel.close",
  "rightPanel.new",
  "rightPanel.toggle",
  "rightPanel.toggleMaximized",
  "sidebar.toggle",
  "terminal.close",
  "terminal.new",
  "terminal.next",
  "terminal.previous",
  "terminal.split",
  "terminal.splitVertical",
  "terminal.toggle",
  "theme.select",
  "themeEditor.toggle",
  "thread.approve",
  "thread.copyReference",
  "thread.decline",
  "thread.editQueuedMessage",
  "thread.fork",
  "thread.jump.1",
  "thread.jump.2",
  "thread.jump.3",
  "thread.jump.4",
  "thread.jump.5",
  "thread.jump.6",
  "thread.jump.7",
  "thread.jump.8",
  "thread.jump.9",
  "thread.mark-done",
  "thread.next",
  "thread.pin",
  "thread.previous",
  "thread.regenerateTitle",
  "thread.settle",
  "thread.sideChat",
  "thread.steerQueuedMessage",
  "thread.stop",
  "thread.undo",
  "threadPanel.toggle",
  "usage.cost",
  "usage.limits",
  "usage.open",
  "usage.period.day",
  "usage.period.month",
  "usage.period.quarter",
  "usage.period.week",
  "usage.tokens",
  "view.reopenClosed",
  "workspace.focusNext",
  "workspace.focusPrevious",
];

const toDetailResult = <A, R>(effect: Effect.Effect<A, KeybindingsConfigError, R>) =>
  effect.pipe(
    Effect.mapError((error) => error.detail),
    Effect.result,
  );

const writeKeybindingsConfig = (configPath: string, rules: readonly KeybindingRule[]) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const encoded = yield* encodeKeybindingsConfigJson(rules);
    yield* fileSystem.makeDirectory(path.dirname(configPath), { recursive: true });
    yield* fileSystem.writeFileString(configPath, encoded);
  });

const readKeybindingsConfig = (configPath: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const rawConfig = yield* fileSystem.readFileString(configPath);
    return yield* decodeKeybindingsConfigJson(rawConfig);
  });

function scriptBindingsAtBackgroundSendCutoff(hiddenSendBindings: 0 | 1) {
  const defaults = SharedKeybindings.DEFAULT_RESOLVED_KEYBINDINGS;
  const firstBackgroundSend = defaults.findIndex(
    (binding) => binding.command === "composer.sendBackground",
  );
  assert.isAtLeast(firstBackgroundSend, 0);
  const visibleDefaults = defaults.length - firstBackgroundSend - hiddenSendBindings;
  return Array.from({ length: MAX_KEYBINDINGS_COUNT - visibleDefaults }, (_, index) => ({
    key: "mod+alt+f1",
    command: `script.filler-${index}.run` as const,
  }));
}

it.layer(NodeServices.layer)("keybindings", (it) => {
  it.effect("parses shortcuts including plus key", () =>
    Effect.sync(() => {
      assert.deepEqual(SharedKeybindings.parseKeybindingShortcut("mod+j"), {
        key: "j",
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        modKey: true,
      });
      assert.deepEqual(SharedKeybindings.parseKeybindingShortcut("mod++"), {
        key: "+",
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        modKey: true,
      });
    }),
  );

  it.effect("compiles valid rule with parsed when AST", () =>
    Effect.sync(() => {
      const compiled = SharedKeybindings.compileResolvedKeybindingRule({
        key: "mod+d",
        command: "terminal.split",
        when: "terminalOpen && !terminalFocus",
      });

      assert.deepEqual(compiled, {
        command: "terminal.split",
        shortcut: {
          key: "d",
          metaKey: false,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          modKey: true,
        },
        whenAst: {
          type: "and",
          left: { type: "identifier", name: "terminalOpen" },
          right: {
            type: "not",
            node: { type: "identifier", name: "terminalFocus" },
          },
        },
      });
    }),
  );

  it.effect("rejects invalid rules", () =>
    Effect.sync(() => {
      assert.isNull(
        SharedKeybindings.compileResolvedKeybindingRule({
          key: "mod+shift+d+o",
          command: "terminal.new",
        }),
      );

      assert.isNull(
        SharedKeybindings.compileResolvedKeybindingRule({
          key: "mod+d",
          command: "terminal.split",
          when: "terminalFocus && (",
        }),
      );

      assert.isNull(
        SharedKeybindings.compileResolvedKeybindingRule({
          key: "mod+d",
          command: "terminal.split",
          when: `${"!".repeat(300)}terminalFocus`,
        }),
      );
    }),
  );

  it.effect("bootstraps default keybindings when config file is missing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      assert.isFalse(yield* fs.exists(keybindingsConfigPath));

      yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        yield* keybindings.syncDefaultKeybindingsOnStartup;
      });

      const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
      assert.deepEqual(persisted, SharedKeybindings.DEFAULT_KEYBINDINGS);
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("uses defaults in runtime when config is malformed without overriding file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* fs.writeFileString(keybindingsConfigPath, "{ not-json");

      const configState = yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        return yield* keybindings.loadConfigState;
      });

      assert.deepEqual(
        configState.keybindings,
        SharedKeybindings.compileResolvedKeybindingsConfig(SharedKeybindings.DEFAULT_KEYBINDINGS),
      );
      assert.deepEqual(configState.issues, [
        {
          kind: "keybindings.malformed-config",
          message: configState.issues[0]?.message ?? "",
        },
      ]);
      assert.equal(yield* fs.readFileString(keybindingsConfigPath), "{ not-json");
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("ignores invalid entries in runtime and reports them as issues", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* fs.writeFileString(
        keybindingsConfigPath,
        JSON.stringify([
          { key: "mod+j", command: "terminal.toggle" },
          { key: "mod+shift+d+o", command: "terminal.new" },
          { key: "mod+x", command: "invalid.command" },
          { key: "mod+", command: "sidebar.toggle" },
          { key: "mod+a+++", command: "sidebar.toggle" },
        ]),
      );

      const configState = yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        return yield* keybindings.loadConfigState;
      });

      assert.isTrue(configState.keybindings.some((entry) => entry.command === "terminal.toggle"));
      assert.isFalse(
        configState.keybindings.some((entry) => String(entry.command) === "invalid.command"),
      );
      assert.deepEqual(configState.issues, [
        {
          kind: "keybindings.invalid-entry",
          index: 1,
          message: configState.issues[0]?.message ?? "",
        },
        {
          kind: "keybindings.invalid-entry",
          index: 2,
          message: configState.issues[1]?.message ?? "",
        },
        {
          kind: "keybindings.invalid-entry",
          index: 3,
          message: configState.issues[2]?.message ?? "",
        },
        {
          kind: "keybindings.invalid-entry",
          index: 4,
          message: configState.issues[3]?.message ?? "",
        },
      ]);

      const keybindings = yield* Keybindings.Keybindings;
      yield* keybindings.syncDefaultKeybindingsOnStartup;
      const saved: ReadonlyArray<Record<string, unknown>> = JSON.parse(
        yield* fs.readFileString(keybindingsConfigPath),
      );
      assert.deepEqual(saved.slice(-5), [
        { key: "mod+j", command: "terminal.toggle" },
        { key: "mod+shift+d+o", command: "terminal.new" },
        { key: "mod+x", command: "invalid.command" },
        { key: "mod+", command: "sidebar.toggle" },
        { key: "mod+a+++", command: "sidebar.toggle" },
      ]);
      assert.isTrue(saved.some((entry) => entry.command === "commandPalette.toggle"));
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("loads every released command after an upgrade", () =>
    Effect.gen(function* () {
      assert.includeMembers(
        [...RELEASED_KEYBINDING_COMMANDS],
        [...STATIC_KEYBINDING_COMMANDS],
        "Add new commands to RELEASED_KEYBINDING_COMMANDS.",
      );
      const fs = yield* FileSystem.FileSystem;
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* fs.writeFileString(
        keybindingsConfigPath,
        JSON.stringify(RELEASED_KEYBINDING_COMMANDS.map((command) => ({ key: "f12", command }))),
      );

      const keybindings = yield* Keybindings.Keybindings;
      yield* keybindings.syncDefaultKeybindingsOnStartup;
      const saved: ReadonlyArray<unknown> = JSON.parse(
        yield* fs.readFileString(keybindingsConfigPath),
      );
      assert.deepEqual(
        saved.filter((entry) => decodeKeybindingRuleExit(entry)._tag === "Failure"),
        [],
        "Saved configs still name these commands. Map each to its replacement in RENAMED_SAVED_COMMANDS.",
      );
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect(
    "upserts missing default keybindings on startup without overriding existing command rules",
    () =>
      Effect.gen(function* () {
        const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
        yield* writeKeybindingsConfig(keybindingsConfigPath, [
          { key: "mod+shift+y", command: "terminal.toggle" },
          { key: "mod+shift+r", command: "script.run-tests.run" },
          { key: "mod+shift+b", command: "script.custom-panel.run" },
          {
            key: "mod+shift+b",
            command: "script.custom-composer.run",
            when: "composerFocus",
          },
        ]);

        const keybindings = yield* Keybindings.Keybindings;
        yield* keybindings.syncDefaultKeybindingsOnStartup;

        const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
        const byCommand = new Map(persisted.map((entry) => [entry.command, entry]));

        const persistedToggle = byCommand.get("terminal.toggle");
        assert.isNotNull(persistedToggle);
        assert.equal(persistedToggle?.key, "mod+shift+y");
        assert.isFalse(
          persisted.some((entry) => entry.command === "terminal.toggle" && entry.key === "mod+j"),
        );

        for (const defaultRule of SharedKeybindings.DEFAULT_KEYBINDINGS) {
          assert.isTrue(byCommand.has(defaultRule.command), `expected ${defaultRule.command}`);
        }
        assert.isTrue(byCommand.has("script.run-tests.run"));

        const configState = yield* keybindings.loadConfigState;
        assert.deepEqual(
          configState.keybindings
            .filter((entry) => entry.shortcut.key === "b" && entry.shortcut.shiftKey)
            .map((entry) => entry.command),
          ["threadPanel.toggle", "script.custom-panel.run", "script.custom-composer.run"],
        );
      }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("upgrades saved mark Done and voice defaults once without touching others", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(
        keybindingsConfigPath,
        JSON.stringify(
          SharedKeybindings.DEFAULT_KEYBINDINGS.map((rule) => {
            if (rule.command === "thread.mark-done") return { ...rule, key: "mod+shift+s" };
            if (rule.command === "composer.dictation") {
              return { ...rule, key: "mod+shift+space", command: "composer.voice" };
            }
            return rule;
          }),
        ),
      );

      const keybindings = yield* Keybindings.Keybindings;
      yield* keybindings.syncDefaultKeybindingsOnStartup;
      assert.deepEqual(
        yield* readKeybindingsConfig(keybindingsConfigPath),
        SharedKeybindings.DEFAULT_KEYBINDINGS,
      );

      const snapshot = yield* keybindings.getSnapshot;
      assert.equal(
        snapshot.keybindings.find((rule) => rule.command === "thread.mark-done")?.shortcut.key,
        "d",
      );
      assert.deepInclude(
        snapshot.keybindings.find((rule) => rule.command === "composer.dictation")?.shortcut,
        { key: "m", ctrlKey: true, modKey: false, shiftKey: false },
      );

      yield* keybindings.syncDefaultKeybindingsOnStartup;
      assert.deepEqual(
        yield* readKeybindingsConfig(keybindingsConfigPath),
        SharedKeybindings.DEFAULT_KEYBINDINGS,
      );

      yield* keybindings.upsertKeybindingRule({
        key: "mod+shift+s",
        command: "thread.mark-done",
        when: "!terminalFocus",
        replace: {
          key: "mod+shift+d",
          command: "thread.mark-done",
          when: "!terminalFocus",
        },
      });
      const customized = yield* readKeybindingsConfig(keybindingsConfigPath);
      yield* Effect.gen(function* () {
        const restarted = yield* Keybindings.Keybindings;
        yield* restarted.syncDefaultKeybindingsOnStartup;
        assert.deepEqual(yield* readKeybindingsConfig(keybindingsConfigPath), customized);
        const restartedSnapshot = yield* restarted.getSnapshot;
        assert.equal(
          restartedSnapshot.keybindings.find((rule) => rule.command === "thread.mark-done")
            ?.shortcut.key,
          "s",
        );
      }).pipe(Effect.provide(Layer.fresh(Keybindings.layer)));
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect.each<readonly KeybindingRule[]>([
    [{ key: "mod+alt+d", command: "thread.mark-done", when: "!terminalFocus" }],
    [{ key: "mod+shift+s", command: "thread.mark-done", when: "composerFocus" }],
    [
      { key: "mod+shift+s", command: "thread.mark-done", when: "!terminalFocus" },
      { key: "mod+alt+d", command: "thread.mark-done" },
    ],
    ...["shift+mod+d", "cmd+shift+d", "ctrl+shift+d"].map((key): readonly KeybindingRule[] => [
      { key: "mod+shift+s", command: "thread.mark-done", when: "!terminalFocus" },
      { key, command: "script.custom-action.run" },
    ]),
    // Off macOS, mod+m is Ctrl+M.
    ...["ctrl+m", "mod+m"].map((key): readonly KeybindingRule[] => [
      { key: "mod+shift+space", command: "composer.dictation", when: "!terminalFocus" },
      { key, command: "script.custom-action.run" },
    ]),
  ])("preserves customized or conflicting moved default shortcuts on startup %#", (rules) =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* writeKeybindingsConfig(keybindingsConfigPath, rules);
      const keybindings = yield* Keybindings.Keybindings;
      yield* keybindings.syncDefaultKeybindingsOnStartup;
      const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
      const commands = new Set(rules.map((rule) => rule.command));
      assert.deepEqual(
        persisted.filter((rule) => commands.has(rule.command)),
        rules,
      );
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("skips conflicting default keybindings on startup and logs a detailed warning", () => {
    const messages: string[] = [];
    const logger = Logger.make(({ message }) => {
      messages.push(String(message));
    });

    return Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* writeKeybindingsConfig(keybindingsConfigPath, [
        { key: "mod+j", command: "script.custom-action.run" },
      ]);

      yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        yield* keybindings.syncDefaultKeybindingsOnStartup;
      });

      const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
      assert.isFalse(persisted.some((entry) => entry.command === "terminal.toggle"));
      assert.isTrue(persisted.some((entry) => entry.command === "script.custom-action.run"));

      assert.isTrue(
        messages.some((message) =>
          message.includes("skipping default keybinding due to shortcut conflict"),
        ),
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(layerKeybindings(), Logger.layer([logger], { mergeWithExisting: false })),
      ),
    );
  });

  it.effect("appends additional custom keybindings for the same command", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* writeKeybindingsConfig(keybindingsConfigPath, [
        { key: "mod+r", command: "script.run-tests.run" },
      ]);
      yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        return yield* keybindings.upsertKeybindingRule({
          key: "mod+shift+r",
          command: "script.run-tests.run",
        });
      });

      const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
      const persistedView = persisted.map(({ key, command }) => ({ key, command }));
      assert.deepEqual(persistedView, [
        { key: "mod+r", command: "script.run-tests.run" },
        { key: "mod+shift+r", command: "script.run-tests.run" },
      ]);
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("replaces only the targeted custom keybinding", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* writeKeybindingsConfig(keybindingsConfigPath, [
        { key: "mod+r", command: "script.run-tests.run" },
        { key: "mod+shift+r", command: "script.run-tests.run" },
      ]);
      yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        return yield* keybindings.upsertKeybindingRule({
          key: "mod+alt+r",
          command: "script.run-tests.run",
          replace: { key: "mod+r", command: "script.run-tests.run" },
        });
      });

      const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
      const persistedView = persisted.map(({ key, command }) => ({ key, command }));
      assert.deepEqual(persistedView, [
        { key: "mod+shift+r", command: "script.run-tests.run" },
        { key: "mod+alt+r", command: "script.run-tests.run" },
      ]);
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("replacing with a rule that already exists elsewhere does not duplicate it", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* writeKeybindingsConfig(keybindingsConfigPath, [
        { key: "mod+r", command: "script.run-tests.run" },
        { key: "mod+alt+r", command: "script.run-tests.run" },
      ]);
      yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        return yield* keybindings.upsertKeybindingRule({
          key: "mod+alt+r",
          command: "script.run-tests.run",
          replace: { key: "mod+r", command: "script.run-tests.run" },
        });
      });

      const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
      const persistedView = persisted.map(({ key, command }) => ({ key, command }));
      assert.deepEqual(persistedView, [{ key: "mod+alt+r", command: "script.run-tests.run" }]);
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("removes only the targeted custom keybinding", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* writeKeybindingsConfig(keybindingsConfigPath, [
        { key: "mod+r", command: "script.run-tests.run" },
        { key: "mod+shift+r", command: "script.run-tests.run" },
      ]);
      yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        return yield* keybindings.removeKeybindingRule({
          key: "mod+r",
          command: "script.run-tests.run",
        });
      });

      const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
      const persistedView = persisted.map(({ key, command }) => ({ key, command }));
      assert.deepEqual(persistedView, [{ key: "mod+shift+r", command: "script.run-tests.run" }]);
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("preserves sibling shortcuts when editing an inherited shortcut", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      const keybindings = yield* Keybindings.Keybindings;
      const target = {
        key: "mod+alt+enter",
        command: "composer.sendBackground",
        when: "composerFocus && draftThreadRoute",
      } as const;
      const sibling = { ...target, key: "mod+enter" };
      const unrelated = { ...sibling, command: "threadPanel.toggle" } as const;
      yield* writeKeybindingsConfig(keybindingsConfigPath, [unrelated]);

      const replacement = { ...target, key: "f8" };
      const saved = yield* keybindings.upsertKeybindingRule({
        ...replacement,
        replace: { ...target, key: "Alt+Mod+Enter", when: "(composerFocus) && draftThreadRoute" },
      });
      const relevant = (rule: (typeof saved.keybindings)[number]) =>
        rule.command === target.command || rule.command === unrelated.command;
      const expected = SharedKeybindings.compileResolvedKeybindingsConfig([
        sibling,
        unrelated,
        replacement,
      ]);
      assert.deepEqual(saved.keybindings.filter(relevant), expected);

      yield* keybindings.syncDefaultKeybindingsOnStartup;
      const snapshot = yield* keybindings.getSnapshot;
      assert.deepEqual(snapshot.keybindings.filter(relevant), expected);
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("preserves sibling shortcuts when adding to an inherited command", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      const keybindings = yield* Keybindings.Keybindings;
      yield* writeKeybindingsConfig(keybindingsConfigPath, []);

      const added = { key: "f9", command: "composer.sendBackground" } as const;
      const saved = yield* keybindings.upsertKeybindingRule(added);
      assert.deepEqual(
        saved.keybindings.filter((rule) => rule.command === added.command),
        SharedKeybindings.compileResolvedKeybindingsConfig([
          { key: "mod+enter", command: added.command, when: "composerFocus && draftThreadRoute" },
          {
            key: "mod+alt+enter",
            command: added.command,
            when: "composerFocus && draftThreadRoute",
          },
          added,
        ]),
      );
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("preserves sibling shortcuts by rejecting an edit that would evict saved rules", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      const keybindings = yield* Keybindings.Keybindings;
      const original = JSON.stringify([
        { key: "f7", command: "terminal.new" },
        ...Array.from({ length: MAX_KEYBINDINGS_COUNT - 2 }, (_, index) => ({
          key: "f1",
          command: `future.command-${index}`,
        })),
      ]);
      yield* fs.writeFileString(keybindingsConfigPath, original);

      const target = {
        key: "mod+enter",
        command: "composer.sendBackground",
        when: "composerFocus && draftThreadRoute",
      } as const;
      const result = yield* toDetailResult(
        keybindings.upsertKeybindingRule({ ...target, key: "f8", replace: target }),
      );
      assertFailure(result, "Not enough room to save this shortcut and its inherited shortcuts.");
      assert.equal(yield* fs.readFileString(keybindingsConfigPath), original);
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("preserves sibling shortcuts only if visible within the binding limit", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      const keybindings = yield* Keybindings.Keybindings;
      yield* writeKeybindingsConfig(keybindingsConfigPath, scriptBindingsAtBackgroundSendCutoff(1));

      const target = {
        key: "mod+alt+enter",
        command: "composer.sendBackground",
        when: "composerFocus && draftThreadRoute",
      } as const;
      const local = { key: "mod+n", command: "chat.newLocal", when: "!terminalFocus" } as const;
      const relevant = (rule: { readonly command: KeybindingCommand }) =>
        rule.command === target.command || rule.command === local.command;
      const before = yield* keybindings.getSnapshot;
      assert.deepEqual(
        before.keybindings.filter(relevant),
        SharedKeybindings.compileResolvedKeybindingsConfig([target, local]),
      );

      const replacement = { ...target, key: "f8" };
      const saved = yield* keybindings.upsertKeybindingRule({ ...replacement, replace: target });
      assert.deepEqual(
        saved.keybindings.filter(relevant),
        SharedKeybindings.compileResolvedKeybindingsConfig([local, replacement]),
      );
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect(
    "preserves sibling shortcuts when an inherited edit target has since become hidden",
    () =>
      Effect.gen(function* () {
        const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
        const keybindings = yield* Keybindings.Keybindings;
        yield* writeKeybindingsConfig(
          keybindingsConfigPath,
          scriptBindingsAtBackgroundSendCutoff(0),
        );

        const target = {
          key: "mod+enter",
          command: "composer.sendBackground",
          when: "composerFocus && draftThreadRoute",
        } as const;
        const sibling = { ...target, key: "mod+alt+enter" };
        const isTargetCommand = (binding: { readonly command: KeybindingCommand }) =>
          binding.command === target.command;
        const before = yield* keybindings.getSnapshot;
        assert.deepEqual(
          before.keybindings.filter(isTargetCommand),
          SharedKeybindings.compileResolvedKeybindingsConfig([target, sibling]),
        );

        const afterUnrelatedSave = yield* keybindings.upsertKeybindingRule({
          key: "mod+alt+f1",
          command: "script.extra.run",
        });
        assert.deepEqual(
          afterUnrelatedSave.keybindings.filter(isTargetCommand),
          SharedKeybindings.compileResolvedKeybindingsConfig([sibling]),
        );

        const replacement = { ...target, key: "f8" };
        const saved = yield* keybindings.upsertKeybindingRule({ ...replacement, replace: target });
        assert.deepEqual(
          saved.keybindings.filter(isTargetCommand),
          SharedKeybindings.compileResolvedKeybindingsConfig([sibling, replacement]),
        );
      }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("unassigns a shortcut without restoring it on startup and can reassign it", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* writeKeybindingsConfig(keybindingsConfigPath, []);
      const keybindings = yield* Keybindings.Keybindings;
      const target = SharedKeybindings.DEFAULT_KEYBINDINGS.find(
        (rule) => rule.command === "composer.sendBackground",
      )!;
      const siblings = SharedKeybindings.DEFAULT_KEYBINDINGS.filter(
        (rule) => rule.command === target.command && rule !== target,
      );
      const removed = yield* keybindings.upsertKeybindingRule({
        ...target,
        when: "false",
        replace: target,
      });
      const expected = SharedKeybindings.compileResolvedKeybindingsConfig([
        ...siblings,
        { ...target, when: "false" },
      ]);
      assert.deepEqual(
        removed.keybindings.filter((rule) => rule.command === target.command),
        expected,
      );
      yield* keybindings.syncDefaultKeybindingsOnStartup;
      const snapshot = yield* keybindings.getSnapshot;
      assert.deepEqual(
        snapshot.keybindings.filter((rule) => rule.command === target.command),
        expected,
      );
      const restored = yield* keybindings.upsertKeybindingRule({
        ...target,
        replace: { ...target, when: "false" },
      });
      assert.deepEqual(
        restored.keybindings.filter((rule) => rule.command === target.command),
        SharedKeybindings.compileResolvedKeybindingsConfig([...siblings, target]),
      );
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("keeps entries it cannot decode when editing other keybindings", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      const futureCommand = { key: "mod+shift+k", command: "command.from-a-newer-build" };
      const badShortcut = { key: "mod+shift+d+o", command: "terminal.new" };
      yield* fs.writeFileString(
        keybindingsConfigPath,
        JSON.stringify([
          { key: "mod+r", command: "script.run-tests.run" },
          futureCommand,
          badShortcut,
        ]),
      );
      const keybindings = yield* Keybindings.Keybindings;
      const persisted = Effect.map(fs.readFileString(keybindingsConfigPath), JSON.parse);

      const saved = yield* keybindings.upsertKeybindingRule({
        key: "mod+shift+r",
        command: "script.run-tests.run",
      });
      assert.equal(saved.issues.length, 2);
      assert.deepEqual(yield* persisted, [
        { key: "mod+r", command: "script.run-tests.run" },
        futureCommand,
        badShortcut,
        { key: "mod+shift+r", command: "script.run-tests.run" },
      ]);

      const removed = yield* keybindings.removeKeybindingRule({
        key: "mod+r",
        command: "script.run-tests.run",
      });
      assert.deepEqual(yield* persisted, [
        futureCommand,
        badShortcut,
        { key: "mod+shift+r", command: "script.run-tests.run" },
      ]);
      const { issues } = yield* keybindings.loadConfigState;
      assert.deepEqual(removed.issues, issues);
      assert.deepEqual(
        issues.map((issue) => issue.kind === "keybindings.invalid-entry" && issue.index),
        [0, 1],
      );
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("removes a hand-written keybinding targeted by its settings spelling", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* writeKeybindingsConfig(keybindingsConfigPath, [
        {
          key: "Shift+Cmd+R",
          command: "script.run-tests.run",
          when: "terminalFocus&&!previewFocus",
        },
        { key: "mod+shift+r", command: "script.run-tests.run" },
        { key: "x\u0000true", command: "script.run-tests.run" },
        { key: "x", command: "script.run-tests.run", when: "true" },
      ]);
      yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        yield* keybindings.removeKeybindingRule({
          key: "meta+shift+r",
          command: "script.run-tests.run",
          when: "terminalFocus && !previewFocus",
        });
        yield* keybindings.removeKeybindingRule({
          key: "x",
          command: "script.run-tests.run",
          when: "true",
        });
      });

      const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
      assert.deepEqual(persisted, [
        { key: "mod+shift+r", command: "script.run-tests.run" },
        { key: "x\u0000true", command: "script.run-tests.run" },
      ]);
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("replaces a hand-written keybinding targeted by its settings spelling", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* writeKeybindingsConfig(keybindingsConfigPath, [
        { key: "escape", command: "script.run-tests.run", when: "a && b && c" },
      ]);
      yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        return yield* keybindings.upsertKeybindingRule({
          key: "mod+alt+r",
          command: "script.run-tests.run",
          replace: { key: "esc", command: "script.run-tests.run", when: "(a && b) && c" },
        });
      });

      const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
      assert.deepEqual(persisted, [{ key: "mod+alt+r", command: "script.run-tests.run" }]);
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("refuses to overwrite malformed keybindings config", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* fs.writeFileString(keybindingsConfigPath, "{ not-json");

      const result = yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        return yield* keybindings.upsertKeybindingRule({
          key: "mod+shift+r",
          command: "script.run-tests.run",
        });
      }).pipe(toDetailResult);
      assertFailure(result, "expected JSON array");

      const persistedRaw = yield* fs.readFileString(keybindingsConfigPath);
      assert.equal(persistedRaw, "{ not-json");
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("retries a failed config read instead of keeping the failure", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* fileSystem.makeDirectory(keybindingsConfigPath, { recursive: true });

      const keybindings = yield* Keybindings.Keybindings;
      const failed = yield* toDetailResult(keybindings.loadConfigState);
      assertFailure(failed, "failed to read keybindings config");

      yield* fileSystem.remove(keybindingsConfigPath, { recursive: true });
      yield* writeKeybindingsConfig(keybindingsConfigPath, [
        { key: "mod+j", command: "terminal.toggle" },
      ]);

      const configState = yield* keybindings.loadConfigState;
      assert.deepEqual(configState.issues, []);
      assert.isTrue(configState.keybindings.some((entry) => entry.command === "terminal.toggle"));
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect("serializes concurrent upserts to avoid lost updates", () =>
    Effect.gen(function* () {
      const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
      yield* writeKeybindingsConfig(keybindingsConfigPath, []);

      const commands = Array.from(
        { length: 20 },
        (_, index): KeybindingCommand => `script.concurrent-${index}.run`,
      );
      yield* Effect.gen(function* () {
        const keybindings = yield* Keybindings.Keybindings;
        yield* Effect.forEach(
          commands,
          (command, index) =>
            keybindings.upsertKeybindingRule({
              key: `mod+${String.fromCharCode(97 + index)}`,
              command,
            }),
          { concurrency: "unbounded", discard: true },
        );
      });

      const persisted = yield* readKeybindingsConfig(keybindingsConfigPath);
      const persistedCommands = new Set(persisted.map((entry) => entry.command));
      for (const command of commands) {
        assert.isTrue(persistedCommands.has(command), `expected persisted command ${command}`);
      }
    }).pipe(Effect.provide(layerKeybindings())),
  );

  it.effect(
    "suppresses change emission when revalidating unchanged keybindings configuration",
    () =>
      Effect.gen(function* () {
        const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
        yield* writeKeybindingsConfig(keybindingsConfigPath, [
          { key: "mod+j", command: "terminal.toggle" },
        ]);

        const keybindings = yield* Keybindings.Keybindings;
        yield* keybindings.start;

        const changes = yield* keybindings.subscribeChanges;

        // Revalidate when config on disk has not changed (e.g. atime bump on Windows).
        // `revalidate` publishes before it returns, so a wrongly emitted event would be
        // buffered in the subscription ahead of the real change observed below.
        yield* keybindings.revalidate;

        yield* writeKeybindingsConfig(keybindingsConfigPath, [
          { key: "mod+j", command: "terminal.toggle" },
          { key: "mod+k", command: "threadPanel.toggle" },
        ]);
        yield* keybindings.revalidate;

        // The first buffered event must be the real change, not the unchanged state.
        const change = Option.getOrThrow(yield* Stream.runHead(changes));
        assert.isTrue(
          change.keybindings.some(
            (rule) =>
              rule.command === "threadPanel.toggle" &&
              rule.shortcut.key === "k" &&
              rule.shortcut.modKey,
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(layerKeybindings())),
  );
});

it.live("reloads a symlinked keybindings file when its target is edited", () =>
  Effect.gen(function* () {
    const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dotfiles = yield* fs.makeTempDirectoryScoped({
      prefix: "supaterm-keybindings-dotfiles-",
    });
    const target = path.join(dotfiles, "keybindings.json");
    yield* writeKeybindingsConfig(target, [{ key: "mod+j", command: "terminal.toggle" }]);
    yield* fs.makeDirectory(path.dirname(keybindingsConfigPath), { recursive: true });
    yield* fs.symlink(target, keybindingsConfigPath);

    const keybindings = yield* Keybindings.Keybindings;
    yield* keybindings.start;
    const changes = yield* keybindings.subscribeChanges;
    const awaitRule = (command: string) =>
      changes.pipe(
        Stream.filter((event) => event.keybindings.some((rule) => rule.command === command)),
        Stream.runHead,
        Effect.timeoutOption("3 seconds"),
      );

    // Setting up the link can leave one late event in the link's own directory, which reads
    // whatever the target holds when it fires. The first edit absorbs it; only a watch on the
    // target's directory can report the second.
    yield* writeKeybindingsConfig(target, [
      { key: "mod+j", command: "terminal.toggle" },
      { key: "mod+k", command: "script.first.run" },
    ]);
    const first = yield* awaitRule("script.first.run");
    assert.isTrue(Option.isSome(first));

    yield* writeKeybindingsConfig(target, [
      { key: "mod+j", command: "terminal.toggle" },
      { key: "mod+k", command: "script.second.run" },
    ]);
    const change = yield* awaitRule("script.second.run");
    assert.isTrue(Option.isSome(change));
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.provideMerge(layerKeybindings(), NodeServices.layer)),
  ),
);

it.live("follows a keybindings symlink retargeted to another file", () =>
  Effect.gen(function* () {
    const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const targetA = path.join(
      yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-keybindings-a-" }),
      "keys.json",
    );
    const targetB = path.join(
      yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-keybindings-b-" }),
      "keys.json",
    );
    yield* writeKeybindingsConfig(targetA, [{ key: "mod+k", command: "script.alpha.run" }]);
    yield* fs.makeDirectory(path.dirname(keybindingsConfigPath), { recursive: true });
    yield* fs.symlink(targetA, keybindingsConfigPath);

    const keybindings = yield* Keybindings.Keybindings;
    yield* keybindings.start;
    const changes = yield* keybindings.subscribeChanges;
    const awaitRule = (command: string) =>
      changes.pipe(
        Stream.filter((event) => event.keybindings.some((rule) => rule.command === command)),
        Stream.runHead,
        Effect.timeoutOption("3 seconds"),
      );

    yield* writeKeybindingsConfig(targetB, [{ key: "mod+k", command: "script.beta.run" }]);
    const nextLink = `${keybindingsConfigPath}.next`;
    yield* fs.symlink(targetB, nextLink);
    yield* fs.rename(nextLink, keybindingsConfigPath);
    assert.isTrue(Option.isSome(yield* awaitRule("script.beta.run")));

    yield* writeKeybindingsConfig(targetB, [{ key: "mod+k", command: "script.gamma.run" }]);
    assert.isTrue(Option.isSome(yield* awaitRule("script.gamma.run")));
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.provideMerge(layerKeybindings(), NodeServices.layer)),
  ),
);

it.live("follows an intermediate link retargeted behind the keybindings symlink", () =>
  Effect.gen(function* () {
    const { keybindingsConfigPath } = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dotfiles = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-keybindings-chain-" });
    const work = path.join(dotfiles, "work.json");
    const home = path.join(dotfiles, "home.json");
    const profile = path.join(dotfiles, "keys.json");
    yield* writeKeybindingsConfig(work, [{ key: "mod+k", command: "script.work.run" }]);
    yield* writeKeybindingsConfig(home, [{ key: "mod+k", command: "script.home.run" }]);
    yield* fs.symlink(work, profile);
    yield* fs.makeDirectory(path.dirname(keybindingsConfigPath), { recursive: true });
    yield* fs.symlink(profile, keybindingsConfigPath);

    const keybindings = yield* Keybindings.Keybindings;
    yield* keybindings.start;
    const changes = yield* keybindings.subscribeChanges;
    const awaitRule = (command: string) =>
      changes.pipe(
        Stream.filter((event) => event.keybindings.some((rule) => rule.command === command)),
        Stream.runHead,
        Effect.timeoutOption("4 seconds"),
      );

    yield* fs.symlink(home, `${profile}.next`);
    yield* fs.rename(`${profile}.next`, profile);
    assert.isTrue(Option.isSome(yield* awaitRule("script.home.run")));

    yield* writeKeybindingsConfig(home, [{ key: "mod+k", command: "script.edited.run" }]);
    assert.isTrue(Option.isSome(yield* awaitRule("script.edited.run")));
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.provideMerge(layerKeybindings(), NodeServices.layer)),
  ),
);
