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

interface ActionListProps {
  readonly actions: ProjectActions;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly disabled: boolean;
  readonly onEdit: (script: ProjectScript) => void;
  readonly onTurnOn: (action: ProjectFileAction) => void;
}

function ProjectActionRow({
  script,
  keybindings,
  disabled,
  onEdit,
  off = false,
  children,
}: Pick<ActionListProps, "keybindings" | "disabled" | "onEdit"> & {
  readonly script: ProjectScript;
  readonly off?: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const shortcut = off
    ? null
    : shortcutLabelForCommand(keybindings, commandForProjectScript(script.id));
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
          {script.previewUrl ? (
            <span className="shrink-0 rounded-sm border border-border/60 px-1.5 py-px text-2xs font-normal text-muted-foreground max-sm:hidden">
              <T>preview · desktop only</T>
            </span>
          ) : null}
        </span>
      }
      description={
        <span className="block max-w-full truncate ps-6">
          {runsWhen.map((when) => `${m(AUTOMATIC_COMMAND_LABELS[when])} · `)}
          <code className="font-mono">{script.command}</code>
        </span>
      }
      control={
        <>
          {shortcut ? <Kbd>{shortcut}</Kbd> : null}
          {children}
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Edit ${{ name: script.name }}`}
            disabled={disabled || off}
            onClick={() => onEdit(script)}
          >
            <SettingsIcon className="size-3.5" />
          </Button>
        </>
      }
    />
  );
}

export function SavedActionsList({ actions, onTurnOn, ...row }: ActionListProps) {
  const gt = useGT();
  return actions.saved.map((script) => {
    const original = actions.file.find(
      (action) => action.status === "replaced" && action.savedId === script.id,
    );
    return (
      <ProjectActionRow key={script.id} script={script} {...row}>
        {original ? (
          <Button
            size="xs"
            variant="outline"
            disabled={row.disabled}
            aria-label={gt`Use the supaterm.json version of ${{ name: original.script.name }}`}
            onClick={() => onTurnOn(original)}
          >
            <T>Use supaterm.json</T>
          </Button>
        ) : null}
      </ProjectActionRow>
    );
  });
}

export function FileActionsList({
  actions,
  onTurnOn,
  onTurnOff,
  unapproved,
  ...row
}: ActionListProps & {
  readonly onTurnOff: (script: ProjectScript) => void;
  /** The names of the scripts that wait for a person's approval to run by themselves. */
  readonly unapproved: readonly string[];
}) {
  const gt = useGT();
  return actions.file.map((action) => {
    if (action.status === "replaced") return null;
    const { script } = action;
    const off = action.status === "off";
    return (
      <ProjectActionRow key={script.id} script={script} off={off} {...row}>
        {/* A switch that is on would say the action runs. */}
        {!off && unapproved.includes(script.name) ? (
          <Badge size="sm" variant="warning">
            <T>Needs approval</T>
          </Badge>
        ) : (
          <Switch
            checked={!off}
            disabled={row.disabled}
            hitArea="comfortable"
            aria-label={gt`Use ${{ name: script.name }} in this project`}
            onCheckedChange={(on) => (on ? onTurnOn(action) : onTurnOff(script))}
          />
        )}
      </ProjectActionRow>
    );
  });
}
