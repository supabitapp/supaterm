import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";

import {
  KeybindingCommand,
  RenamedKeybindingCommand,
  ResolvedKeybindingsConfig,
  STATIC_KEYBINDING_COMMANDS,
} from "./keybindings.ts";

const decode = <S extends Schema.Top>(
  schema: S,
  input: unknown,
): Effect.Effect<Schema.Schema.Type<S>, Schema.SchemaError, never> =>
  Schema.decodeUnknownEffect(schema as never)(input) as Effect.Effect<
    Schema.Schema.Type<S>,
    Schema.SchemaError,
    never
  >;

const encodeResolvedKeybindings = Schema.encodeEffect(ResolvedKeybindingsConfig);
const decodeKeybindingCommandExit = Schema.decodeUnknownExit(KeybindingCommand);
const decodeRenamedKeybindingCommandExit = Schema.decodeUnknownExit(RenamedKeybindingCommand);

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
  "chat.citeSelection",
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
  "composer.sendAndNextThread",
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
  "thread.toggleRead",
  "thread.mark-done",
  "thread.next",
  "thread.nextTurn",
  "thread.pin",
  "thread.popout",
  "thread.previous",
  "thread.previousTurn",
  "thread.recent.next",
  "thread.recent.previous",
  "thread.regenerateTitle",
  "thread.settle",
  "thread.sideChat",
  "thread.steerQueuedMessage",
  "thread.stop",
  "thread.undo",
  "threadPanel.toggle",
  "threadPicker.toggle",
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

const shortcut = {
  key: "p",
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  modKey: true,
};

it.effect("drops resolved rules with commands this build does not know", () =>
  Effect.gen(function* () {
    const parsed = yield* decode(ResolvedKeybindingsConfig, [
      { command: "terminal.toggle", shortcut },
      { command: "someFuture.toggle", shortcut },
      { command: "filePicker.toggle", shortcut },
    ]);
    assert.deepEqual(
      parsed.map((rule) => rule.command),
      ["terminal.toggle", "filePicker.toggle"],
    );
  }),
);

it.effect("keeps released turn shortcuts on the wire and accepts their aliases", () =>
  Effect.gen(function* () {
    const parsed = yield* decode(ResolvedKeybindingsConfig, [
      { command: "conversation.previousTurn", shortcut },
      { command: "thread.nextTurn", shortcut },
      { command: "thread.settle", shortcut },
    ]);
    assert.deepEqual(
      parsed.map((rule) => rule.command),
      ["conversation.previousTurn", "conversation.nextTurn", "thread.mark-done"],
    );
    const encoded = yield* encodeResolvedKeybindings(parsed);
    assert.deepEqual(
      encoded.map((rule) => rule.command),
      ["conversation.previousTurn", "conversation.nextTurn", "thread.mark-done"],
    );
  }),
);

it.effect("keeps Space shortcuts across the wire", () =>
  Effect.gen(function* () {
    const rules = [{ command: "terminal.toggle" as const, shortcut: { ...shortcut, key: " " } }];
    const encoded = yield* encodeResolvedKeybindings(rules);
    const parsed = yield* decode(ResolvedKeybindingsConfig, JSON.parse(JSON.stringify(encoded)));
    assert.deepEqual(parsed, rules);
  }),
);

it("keeps every released command readable from saved configs", () => {
  assert.includeMembers(
    [...RELEASED_KEYBINDING_COMMANDS],
    [...STATIC_KEYBINDING_COMMANDS],
    "Add new commands to RELEASED_KEYBINDING_COMMANDS.",
  );
  const isCurrent = (command: string) => decodeKeybindingCommandExit(command)._tag === "Success";
  const isRenamed = (command: string) =>
    decodeRenamedKeybindingCommandExit(command)._tag === "Success";
  assert.deepEqual(
    RELEASED_KEYBINDING_COMMANDS.filter((command) => !isCurrent(command) && !isRenamed(command)),
    [],
    "Saved configs still name these commands. Add each rename to RenamedKeybindingCommand.",
  );
  assert.deepEqual(
    RELEASED_KEYBINDING_COMMANDS.filter((command) => isCurrent(command) && isRenamed(command)),
    [],
    "RenamedKeybindingCommand must not rename a command that still exists.",
  );
});
