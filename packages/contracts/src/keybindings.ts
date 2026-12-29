import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { ForwardCompatibleArray, TrimmedString } from "./baseSchemas.ts";

const MAX_KEYBINDING_VALUE_LENGTH = 64;
const MAX_KEYBINDING_WHEN_LENGTH = 256;
export const MAX_WHEN_EXPRESSION_DEPTH = 64;
export const MAX_SCRIPT_ID_LENGTH = 24;
export const MAX_KEYBINDINGS_COUNT = 256;

export const THREAD_JUMP_KEYBINDING_COMMANDS = [
  "thread.jump.1",
  "thread.jump.2",
  "thread.jump.3",
  "thread.jump.4",
  "thread.jump.5",
  "thread.jump.6",
  "thread.jump.7",
  "thread.jump.8",
  "thread.jump.9",
] as const;
export type ThreadJumpKeybindingCommand = (typeof THREAD_JUMP_KEYBINDING_COMMANDS)[number];

export const MODEL_PICKER_JUMP_KEYBINDING_COMMANDS = [
  "modelPicker.jump.1",
  "modelPicker.jump.2",
  "modelPicker.jump.3",
  "modelPicker.jump.4",
  "modelPicker.jump.5",
  "modelPicker.jump.6",
  "modelPicker.jump.7",
  "modelPicker.jump.8",
  "modelPicker.jump.9",
] as const;
export type ModelPickerJumpKeybindingCommand =
  (typeof MODEL_PICKER_JUMP_KEYBINDING_COMMANDS)[number];

export const PROJECT_PICKER_JUMP_KEYBINDING_COMMANDS = [
  "projectPicker.jump.1",
  "projectPicker.jump.2",
  "projectPicker.jump.3",
  "projectPicker.jump.4",
  "projectPicker.jump.5",
  "projectPicker.jump.6",
  "projectPicker.jump.7",
  "projectPicker.jump.8",
  "projectPicker.jump.9",
] as const;

export const HOST_PICKER_JUMP_KEYBINDING_COMMANDS = [
  "hostPicker.jump.1",
  "hostPicker.jump.2",
  "hostPicker.jump.3",
  "hostPicker.jump.4",
  "hostPicker.jump.5",
  "hostPicker.jump.6",
  "hostPicker.jump.7",
  "hostPicker.jump.8",
  "hostPicker.jump.9",
] as const;

export const BRANCH_PICKER_JUMP_KEYBINDING_COMMANDS = [
  "branchPicker.jump.1",
  "branchPicker.jump.2",
  "branchPicker.jump.3",
  "branchPicker.jump.4",
  "branchPicker.jump.5",
  "branchPicker.jump.6",
  "branchPicker.jump.7",
  "branchPicker.jump.8",
  "branchPicker.jump.9",
] as const;

export const PANE_FOCUS_KEYBINDING_COMMANDS = [
  "pane.focus.1",
  "pane.focus.2",
  "pane.focus.3",
  "pane.focus.4",
] as const;

const PANE_KEYBINDING_COMMANDS = [
  "pane.splitRight",
  "pane.splitDown",
  "pane.close",
  "pane.closeOthers",
  "pane.focusNext",
  "pane.focusPrevious",
  ...PANE_FOCUS_KEYBINDING_COMMANDS,
] as const;

const THREAD_KEYBINDING_COMMANDS = [
  "thread.stop",
  "thread.approve",
  "thread.decline",
  "thread.steerQueuedMessage",
  "thread.editQueuedMessage",
  "thread.previous",
  "thread.next",
  "conversation.previousTurn",
  "conversation.nextTurn",
  "thread.recent.next",
  "thread.recent.previous",
  "thread.copyReference",
  "thread.toggleRead",
  "thread.fork",
  "thread.sideChat",
  "thread.mark-done",
  "thread.pin",
  "thread.popout",
  "thread.regenerateTitle",
  "thread.undo",
  ...THREAD_JUMP_KEYBINDING_COMMANDS,
] as const;

const MODEL_PICKER_KEYBINDING_COMMANDS = [
  "modelPicker.toggle",
  "modelPicker.previousProvider",
  "modelPicker.nextProvider",
  ...MODEL_PICKER_JUMP_KEYBINDING_COMMANDS,
] as const;

export const STATIC_KEYBINDING_COMMANDS = [
  "workspace.focusNext",
  "workspace.focusPrevious",
  "sidebar.toggle",
  "navigation.back",
  "navigation.forward",
  "terminal.toggle",
  "terminal.split",
  "terminal.splitVertical",
  "terminal.new",
  "terminal.close",
  "terminal.previous",
  "terminal.next",
  "rightPanel.toggle",
  "rightPanel.new",
  "threadPanel.toggle",
  "rightPanel.toggleMaximized",
  "rightPanel.close",
  "view.reopenClosed",
  "pullRequest.copyNumber",
  "diff.toggle",
  "preview.toggle",
  "preview.refresh",
  "preview.focusUrl",
  "preview.zoomIn",
  "preview.zoomOut",
  "preview.resetZoom",
  "preview.find",
  "commandPalette.toggle",
  "threadPicker.toggle",
  "filePicker.toggle",
  "projectSearch.toggle",
  "projectPicker.toggle",
  "projectPicker.noProject",
  ...PROJECT_PICKER_JUMP_KEYBINDING_COMMANDS,
  "usage.open",
  "automations.open",
  "theme.select",
  "appearance.cycle",
  "themeEditor.toggle",
  "composer.stash",
  "composer.submit",
  "composer.toggleFastMode",
  "composer.dictation",
  "composer.sendAlternate",
  "composer.sendBackground",
  "composer.sendAndNewThread",
  "composer.sendAndNextThread",
  "composer.host",
  ...HOST_PICKER_JUMP_KEYBINDING_COMMANDS,
  "composer.cycleHost",
  "composer.effort",
  "composer.increaseEffort",
  "composer.decreaseEffort",
  "composer.mode",
  "composer.workspace",
  "composer.previousWorktree",
  "composer.branch",
  ...BRANCH_PICKER_JUMP_KEYBINDING_COMMANDS,
  "chat.new",
  "chat.newLocal",
  "chat.newWithoutProject",
  "chat.find",
  "chat.citeSelection",
  "conversation.scrollUp",
  "conversation.scrollDown",
  "conversation.scrollToEnd",
  "editor.openFavorite",
  "usage.cost",
  "usage.tokens",
  "usage.limits",
  "usage.period.day",
  "usage.period.week",
  "usage.period.month",
  "usage.period.quarter",
  ...MODEL_PICKER_KEYBINDING_COMMANDS,
  ...THREAD_KEYBINDING_COMMANDS,
  ...PANE_KEYBINDING_COMMANDS,
] as const;

export const SCRIPT_RUN_COMMAND_PATTERN = Schema.TemplateLiteral([
  Schema.Literal("script."),
  Schema.NonEmptyString.check(
    Schema.isMaxLength(MAX_SCRIPT_ID_LENGTH),
    Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/),
  ),
  Schema.Literal(".run"),
]);

export const KeybindingCommand = Schema.Union([
  Schema.Literals(STATIC_KEYBINDING_COMMANDS),
  SCRIPT_RUN_COMMAND_PATTERN,
]);
export type KeybindingCommand = typeof KeybindingCommand.Type;

const renamedCommand = <
  const From extends string,
  const To extends (typeof STATIC_KEYBINDING_COMMANDS)[number],
>(
  from: From,
  to: To,
) =>
  Schema.Literal(from).pipe(
    Schema.decodeTo(Schema.Literal(to), {
      decode: SchemaGetter.transform(() => to),
      encode: SchemaGetter.forbidden(() => `${from} was renamed to ${to}.`),
    }),
  );

export const RenamedKeybindingCommand = Schema.Union([
  renamedCommand("composer.voice", "composer.dictation"),
  renamedCommand("thread.settle", "thread.mark-done"),
  renamedCommand("thread.previousTurn", "conversation.previousTurn"),
  renamedCommand("thread.nextTurn", "conversation.nextTurn"),
]);

export const KeybindingValue = TrimmedString.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_KEYBINDING_VALUE_LENGTH),
);

export const KeybindingWhen = TrimmedString.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_KEYBINDING_WHEN_LENGTH),
);
export const KeybindingRule = Schema.Struct({
  key: KeybindingValue,
  command: KeybindingCommand,
  when: Schema.optional(KeybindingWhen),
});
export type KeybindingRule = typeof KeybindingRule.Type;

export const KeybindingsConfig = Schema.Array(KeybindingRule).check(
  Schema.isMaxLength(MAX_KEYBINDINGS_COUNT),
);
export type KeybindingsConfig = typeof KeybindingsConfig.Type;

export const KeybindingShortcut = Schema.Struct({
  // Untrimmed: the Space key resolves to " ".
  key: Schema.NonEmptyString.check(Schema.isMaxLength(MAX_KEYBINDING_VALUE_LENGTH)),
  metaKey: Schema.Boolean,
  ctrlKey: Schema.Boolean,
  shiftKey: Schema.Boolean,
  altKey: Schema.Boolean,
  modKey: Schema.Boolean,
});
export type KeybindingShortcut = typeof KeybindingShortcut.Type;

export const PreviewForwardedShortcut = Schema.Struct({
  command: KeybindingCommand,
  shortcut: KeybindingShortcut,
});
export type PreviewForwardedShortcut = typeof PreviewForwardedShortcut.Type;

const KeybindingWhenNodeRef = Schema.suspend(
  (): Schema.Codec<KeybindingWhenNode> => KeybindingWhenNode,
);
export const KeybindingWhenNode = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("identifier"),
    name: Schema.NonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal("not"),
    node: KeybindingWhenNodeRef,
  }),
  Schema.Struct({
    type: Schema.Literal("and"),
    left: KeybindingWhenNodeRef,
    right: KeybindingWhenNodeRef,
  }),
  Schema.Struct({
    type: Schema.Literal("or"),
    left: KeybindingWhenNodeRef,
    right: KeybindingWhenNodeRef,
  }),
]);
export type KeybindingWhenNode =
  | { type: "identifier"; name: string }
  | { type: "not"; node: KeybindingWhenNode }
  | { type: "and"; left: KeybindingWhenNode; right: KeybindingWhenNode }
  | { type: "or"; left: KeybindingWhenNode; right: KeybindingWhenNode };

export const ResolvedKeybindingRule = Schema.Struct({
  // A server from before a rename still sends the old name.
  command: Schema.Union([KeybindingCommand, RenamedKeybindingCommand]),
  shortcut: KeybindingShortcut,
  whenAst: Schema.optional(KeybindingWhenNode),
}).annotate({ parseOptions: { onExcessProperty: "ignore" } });
export type ResolvedKeybindingRule = typeof ResolvedKeybindingRule.Type;

/** Drops undecodable rules without failing the connection. */
export const ResolvedKeybindingsConfig = ForwardCompatibleArray(ResolvedKeybindingRule).check(
  Schema.isMaxLength(MAX_KEYBINDINGS_COUNT),
);
export type ResolvedKeybindingsConfig = typeof ResolvedKeybindingsConfig.Type;

export class KeybindingsConfigError extends Schema.TaggedError<KeybindingsConfigError>()(
  "KeybindingsConfigParseError",
  {
    configPath: Schema.String,
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Unable to parse keybindings config at ${this.configPath}: ${this.detail}`;
  }
}
