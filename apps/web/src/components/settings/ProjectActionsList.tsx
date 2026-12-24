import type { ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import type { ProjectScript } from "@supaterm/contracts/project";
import type { ProjectActions, ProjectFileAction } from "@supaterm/shared/projectScripts";
import { PencilIcon } from "@supaterm/icons";
import { type ReactNode, useId } from "react";
import { shortcutLabelForCommand } from "../../keybindings";
import { commandForProjectScript, projectScriptTriggers } from "../../projectScripts";
import { textDirection } from "../../textDirection";
import { ScriptIcon } from "../projectScriptEditor";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Switch } from "../ui/switch";
import { WORKTREE_LAYOUT_COMMAND_LABELS as AUTOMATIC_COMMAND_LABELS } from "../WorktreeLayoutApprovalDialogHost";
import { SettingsInertControl, SettingsRow } from "./settingsLayout";
import type { ActionApproval } from "./useProjectActionApprovals";
import { T, useGT, useMessages } from "gt-react";

interface ActionListProps {
  readonly actions: ProjectActions;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly disabled: boolean;
  /** Why this connection cannot change the actions. */
  readonly lockedReason: string | undefined;
  readonly onEdit: (script: ProjectScript) => void;
  readonly onTurnOn: (action: ProjectFileAction) => void;
}

function ProjectActionRow({
  script,
  keybindings,
  disabled,
  lockedReason,
  onEdit,
  off = false,
  status,
  children,
}: Pick<ActionListProps, "keybindings" | "disabled" | "lockedReason" | "onEdit"> & {
  readonly script: ProjectScript;
  readonly off?: boolean;
  /** Shown beside the controls, so it stays readable while they are locked. */
  readonly status?: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const shortcut = off
    ? null
    : shortcutLabelForCommand(keybindings, commandForProjectScript(script.id));
  const m = useMessages();
  const runsWhen = projectScriptTriggers(script);
  const nameId = useId();
  const controls = (
    <>
      {children}
      <Button
        size="icon-sm"
        variant="ghost-muted"
        aria-label={gt`Edit ${{ name: script.name }}`}
        disabled={disabled || off}
        onClick={() => onEdit(script)}
      >
        <PencilIcon className="size-3.5" />
      </Button>
    </>
  );
  return (
    <SettingsRow
      className="py-2"
      title={
        <span className="flex min-w-0 items-center gap-2">
          <ScriptIcon icon={script.icon} className="size-4 shrink-0 text-muted-foreground" />
          <span id={nameId} dir={textDirection(script.name)} className="min-w-0 truncate">
            {script.name}
          </span>
          {runsWhen.length > 0 || script.previewUrl ? (
            <span className="flex shrink-0 items-center gap-1.5 @max-[32rem]/settings-row:hidden">
              {runsWhen.map((when) => (
                <Badge key={when} size="sm" variant="outline">
                  {m(AUTOMATIC_COMMAND_LABELS[when])}
                </Badge>
              ))}
              {script.previewUrl ? (
                <Badge size="sm" variant="outline">
                  <T>preview · desktop only</T>
                </Badge>
              ) : null}
            </span>
          ) : null}
        </span>
      }
      description={
        <span className="block ps-6">
          {runsWhen.length > 0 ? (
            <span className="block @min-[32rem]/settings-row:hidden">
              {runsWhen.map((when) => m(AUTOMATIC_COMMAND_LABELS[when])).join(" · ")}
            </span>
          ) : null}
          <code className="block truncate font-mono">{script.command}</code>
        </span>
      }
      control={
        <>
          {shortcut ? <Kbd>{shortcut}</Kbd> : null}
          {status}
          {lockedReason === undefined ? (
            controls
          ) : (
            <SettingsInertControl reason={lockedReason} labelledBy={nameId}>
              {controls}
            </SettingsInertControl>
          )}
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
  approvalOf,
  ...row
}: ActionListProps & {
  readonly onTurnOff: (script: ProjectScript) => void;
  readonly approvalOf: (script: ProjectScript) => ActionApproval;
}) {
  const gt = useGT();
  return actions.file.map((action) => {
    if (action.status === "replaced") return null;
    const { script } = action;
    const off = action.status === "off";
    const approval = off ? "approved" : approvalOf(script);
    return (
      <ProjectActionRow
        key={script.id}
        script={script}
        off={off}
        status={
          approval === "needed" ? (
            <Badge size="sm" variant="warning">
              <T>Needs approval</T>
            </Badge>
          ) : null
        }
        {...row}
      >
        {/* A switch that is on would say the action runs. */}
        {approval === "needed" || approval === "unknown" ? null : (
          <Switch
            checked={!off}
            disabled={row.disabled || approval === "checking"}
            hitArea="comfortable"
            aria-label={gt`Use ${{ name: script.name }} in this project`}
            onCheckedChange={(on) => (on ? onTurnOn(action) : onTurnOff(script))}
          />
        )}
      </ProjectActionRow>
    );
  });
}
