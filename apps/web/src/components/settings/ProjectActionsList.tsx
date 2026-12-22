import type {
  ProjectScript,
  ProjectScriptApproval,
  ResolvedKeybindingsConfig,
} from "@supaterm/contracts";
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
import { SettingsRow } from "./settingsLayout";
import { T, useGT } from "gt-react";

function ActionBadge({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded-sm border border-border/60 px-1.5 py-px text-2xs font-normal text-muted-foreground">
      {children}
    </span>
  );
}

function ProjectActionRow({
  script,
  badge,
  control,
}: {
  script: ProjectScript;
  badge?: ReactNode;
  control: ReactNode;
}) {
  const gt = useGT();
  return (
    <SettingsRow
      className="py-2"
      title={
        <span className="flex min-w-0 items-center gap-2">
          <ScriptIcon icon={script.icon} className="size-4 shrink-0 text-muted-foreground" />
          <span dir={textDirection(script.name)} className="min-w-0 truncate">
            {script.name}
          </span>
          {script.runOnWorktreeCreate ? (
            <ActionBadge>
              {gt({ context: "badge, action runs when a worktree is created" })`setup`}
            </ActionBadge>
          ) : null}
          {script.runOnDone ? (
            <ActionBadge>
              {gt({ context: "badge, action runs when the thread is marked Done" })`on Done`}
            </ActionBadge>
          ) : null}
          {script.previewUrl ? (
            <span className="contents max-sm:hidden">
              <ActionBadge>
                <T>preview · desktop only</T>
              </ActionBadge>
            </span>
          ) : null}
          {badge}
        </span>
      }
      description={<code className="block max-w-full truncate font-mono">{script.command}</code>}
      control={control}
    />
  );
}

export function ProjectActionsList({
  actions,
  keybindings,
  disabled,
  onEdit,
  onTurnOff,
  onTurnOn,
  onApprove,
  unapproved,
}: {
  actions: ProjectActions;
  /** The file's scripts that would run by themselves once a person approves them. */
  unapproved: readonly ProjectScriptApproval[];
  onApprove: ((script: ProjectScriptApproval) => void) | undefined;
  keybindings: ResolvedKeybindingsConfig;
  disabled: boolean;
  onEdit: (script: ProjectScript) => void;
  onTurnOff: (script: ProjectScript) => void;
  onTurnOn: (action: ProjectFileAction) => void;
}) {
  const gt = useGT();
  const shortcut = (script: ProjectScript) => {
    const label = shortcutLabelForCommand(keybindings, commandForProjectScript(script.id));
    return label ? <Kbd>{label}</Kbd> : null;
  };
  const edit = (script: ProjectScript, off = false) => (
    <Button
      size="icon-sm"
      variant="ghost-muted"
      aria-label={gt`Edit ${{ name: script.name }}`}
      disabled={disabled || off}
      onClick={() => onEdit(script)}
    >
      <SettingsIcon className="size-3.5" />
    </Button>
  );
  return (
    <>
      {actions.saved.map((script) => {
        const original = actions.file.find(
          (action) => action.status === "replaced" && action.savedId === script.id,
        );
        return (
          <ProjectActionRow
            key={script.id}
            script={script}
            control={
              <>
                {shortcut(script)}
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
                {edit(script)}
              </>
            }
          />
        );
      })}
      {actions.file.map((action) => {
        if (action.status === "replaced") return null;
        const pending =
          action.status === "on"
            ? unapproved.find(
                // The row must show the very text an approval covers, not an unsaved edit of it.
                ({ name, command }) =>
                  name === action.script.name && command === action.script.command,
              )
            : undefined;
        return (
          <ProjectActionRow
            key={action.script.id}
            script={action.script}
            badge={
              <>
                <ActionBadge>supaterm.json</ActionBadge>
                {pending ? (
                  <Badge size="sm" variant="warning">
                    <T>Needs approval</T>
                  </Badge>
                ) : null}
              </>
            }
            control={
              <>
                {action.status === "on" ? shortcut(action.script) : null}
                {pending ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={onApprove === undefined}
                    aria-label={gt`Approve ${{ name: pending.name }}`}
                    onClick={() => onApprove?.(pending)}
                  >
                    <T>Approve</T>
                  </Button>
                ) : null}
                <Switch
                  checked={action.status === "on"}
                  disabled={disabled}
                  hitArea="comfortable"
                  aria-label={gt`Use ${{ name: action.script.name }} in this project`}
                  onCheckedChange={(on) => (on ? onTurnOn(action) : onTurnOff(action.script))}
                />
                {edit(action.script, action.status === "off")}
              </>
            }
          />
        );
      })}
    </>
  );
}
