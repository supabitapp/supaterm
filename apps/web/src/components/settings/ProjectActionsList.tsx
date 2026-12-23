import type { ProjectScript, ResolvedKeybindingsConfig } from "@supaterm/contracts";
import type { ProjectActions, ProjectFileAction } from "@supaterm/shared/projectScripts";
import { SettingsIcon } from "@supaterm/icons";
import type { ReactNode } from "react";
import { shortcutLabelForCommand } from "../../keybindings";
import { commandForProjectScript } from "../../projectScripts";
import { textDirection } from "../../textDirection";
import { ScriptIcon } from "../projectScriptEditor";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Switch } from "../ui/switch";
import { WORKTREE_LAYOUT_COMMAND_LABELS as AUTOMATIC_COMMAND_LABELS } from "../WorktreeLayoutApprovalDialogHost";
import { SettingsRow } from "./settingsLayout";
import { T, useGT, useMessages } from "gt-react";

function ProjectActionRow({ script, control }: { script: ProjectScript; control: ReactNode }) {
  const m = useMessages();
  const runsWhen = [
    ...(script.runOnWorktreeCreate ? (["setup"] as const) : []),
    ...(script.runOnDone ? (["done"] as const) : []),
  ];
  return (
    <SettingsRow
      className="py-2"
      title={
        <span className="flex min-w-0 items-center gap-2">
          <ScriptIcon icon={script.icon} className="size-4 shrink-0 text-muted-foreground" />
          <span dir={textDirection(script.name)} className="min-w-0 truncate">
            {script.name}
          </span>
          {runsWhen.length > 0 ? (
            <span className="shrink-0 text-xs font-normal text-muted-foreground max-sm:hidden">
              {runsWhen.map((when) => m(AUTOMATIC_COMMAND_LABELS[when])).join(" · ")}
            </span>
          ) : null}
          {script.previewUrl ? (
            <span className="contents max-sm:hidden">
              <span className="shrink-0 rounded-sm border border-border/60 px-1.5 py-px text-2xs font-normal text-muted-foreground">
                <T>preview · desktop only</T>
              </span>
            </span>
          ) : null}
        </span>
      }
      description={<code className="block max-w-full truncate font-mono">{script.command}</code>}
      control={control}
    />
  );
}

interface ActionListProps {
  readonly actions: ProjectActions;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly disabled: boolean;
  readonly onEdit: (script: ProjectScript) => void;
  readonly onTurnOn: (action: ProjectFileAction) => void;
}

function ActionShortcut({
  script,
  keybindings,
}: {
  script: ProjectScript;
  keybindings: ResolvedKeybindingsConfig;
}) {
  const label = shortcutLabelForCommand(keybindings, commandForProjectScript(script.id));
  return label ? <Kbd>{label}</Kbd> : null;
}

function EditActionButton({
  script,
  disabled,
  onEdit,
}: Pick<ActionListProps, "disabled" | "onEdit"> & { script: ProjectScript }) {
  const gt = useGT();
  return (
    <Button
      size="icon-sm"
      variant="ghost-muted"
      aria-label={gt`Edit ${{ name: script.name }}`}
      disabled={disabled}
      onClick={() => onEdit(script)}
    >
      <SettingsIcon className="size-3.5" />
    </Button>
  );
}

export function SavedActionsList({
  actions,
  keybindings,
  disabled,
  onEdit,
  onTurnOn,
}: ActionListProps) {
  const gt = useGT();
  return actions.saved.map((script) => {
    const original = actions.file.find(
      (action) => action.status === "replaced" && action.savedId === script.id,
    );
    return (
      <ProjectActionRow
        key={script.id}
        script={script}
        control={
          <>
            <ActionShortcut script={script} keybindings={keybindings} />
            {original ? (
              <Button
                size="xs"
                variant="outline"
                disabled={disabled}
                aria-label={gt`Use the supaterm.json version of ${{ name: original.script.name }}`}
                onClick={() => onTurnOn(original)}
              >
                <T>Use supaterm.json</T>
              </Button>
            ) : null}
            <EditActionButton script={script} disabled={disabled} onEdit={onEdit} />
          </>
        }
      />
    );
  });
}

export function FileActionsList({
  actions,
  keybindings,
  disabled,
  onEdit,
  onTurnOff,
  onTurnOn,
  unapproved,
}: ActionListProps & {
  readonly onTurnOff: (script: ProjectScript) => void;
  /** The names of the scripts that wait for a person's approval to run by themselves. */
  readonly unapproved: readonly string[];
}) {
  const gt = useGT();
  return actions.file.map((action) => {
    if (action.status === "replaced") return null;
    const { script } = action;
    const on = action.status === "on";
    return (
      <ProjectActionRow
        key={script.id}
        script={script}
        control={
          <>
            {on ? <ActionShortcut script={script} keybindings={keybindings} /> : null}
            {/* A switch that is on would say the action runs. */}
            {on && unapproved.includes(script.name) ? (
              <Badge size="sm" variant="warning">
                <T>Needs approval</T>
              </Badge>
            ) : (
              <Switch
                checked={on}
                disabled={disabled}
                hitArea="comfortable"
                aria-label={gt`Use ${{ name: script.name }} in this project`}
                onCheckedChange={(next) => (next ? onTurnOn(action) : onTurnOff(script))}
              />
            )}
            <EditActionButton script={script} disabled={disabled || !on} onEdit={onEdit} />
          </>
        }
      />
    );
  });
}
