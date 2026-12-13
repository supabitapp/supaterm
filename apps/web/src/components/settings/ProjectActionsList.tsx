import type { ProjectScript, ResolvedKeybindingsConfig } from "@supaterm/contracts";
import { SettingsIcon } from "@supaterm/icons";
import { shortcutLabelForCommand } from "../../keybindings";
import { commandForProjectScript } from "../../projectScripts";
import { textDirection } from "../../textDirection";
import { ScriptIcon } from "../projectScriptEditor";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { SettingsRow } from "./settingsLayout";
import { T, useGT } from "gt-react";

export function ProjectActionsList({
  scripts,
  keybindings,
  disabled,
  onEdit,
}: {
  scripts: readonly ProjectScript[];
  keybindings: ResolvedKeybindingsConfig;
  disabled: boolean;
  onEdit: (script: ProjectScript) => void;
}) {
  const gt = useGT();
  return scripts.map((script) => {
    const shortcutLabel = shortcutLabelForCommand(keybindings, commandForProjectScript(script.id));
    return (
      <SettingsRow
        key={script.id}
        className="py-2"
        title={
          <span className="flex min-w-0 items-center gap-2">
            <ScriptIcon icon={script.icon} className="size-4 shrink-0 text-muted-foreground" />
            <span dir={textDirection(script.name)} className="min-w-0 truncate">
              {script.name}
            </span>
            {script.runOnWorktreeCreate ? (
              <span className="shrink-0 rounded-sm border border-border/60 px-1.5 py-px text-2xs font-normal text-muted-foreground">
                {gt({ context: "badge, action runs when a worktree is created" })`setup`}
              </span>
            ) : null}
            {script.runOnDone ? (
              <span className="shrink-0 rounded-sm border border-border/60 px-1.5 py-px text-2xs font-normal text-muted-foreground">
                {gt({ context: "badge, action runs when the thread is marked Done" })`on Done`}
              </span>
            ) : null}
            {script.previewUrl ? (
              <span className="shrink-0 rounded-sm border border-border/60 px-1.5 py-px text-2xs font-normal text-muted-foreground max-sm:hidden">
                <T>preview · desktop only</T>
              </span>
            ) : null}
          </span>
        }
        description={<code className="block max-w-full truncate font-mono">{script.command}</code>}
        control={
          <>
            {shortcutLabel ? <Kbd>{shortcutLabel}</Kbd> : null}
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Edit ${{ name: script.name }}`}
              disabled={disabled}
              onClick={() => onEdit(script)}
            >
              <SettingsIcon className="size-3.5" />
            </Button>
          </>
        }
      />
    );
  });
}
