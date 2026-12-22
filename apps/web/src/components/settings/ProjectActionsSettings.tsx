import { scopedSettingsTargetMember } from "./scopedSettings";
import { AuthSettingsWriteScope, EnvironmentId } from "@supaterm/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@supaterm/shared/keybindings";
import { PlusIcon } from "@supaterm/icons";
import { useState } from "react";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import { useProjectActions } from "../../hooks/useProjectActions";
import { useEnvironments } from "../../state/environments";
import {
  EMPTY_PROJECT_SCRIPT_INPUT,
  editorRequestForScript,
  ProjectScriptEditorDialog,
  type ProjectScriptEditorRequest,
} from "../projectScriptEditor";
import { Button } from "../ui/button";
import { ProjectActionsList } from "./ProjectActionsList";
import { useProjectScriptSettings } from "./useProjectScriptSettings";
import { SettingsRow, SettingsSection, useSettingsControlLock } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { T, useGT } from "gt-react";

const ACTION_SETTING_KEYS = ["defaultProjectScripts"] as const;

export function ProjectActionsSettings() {
  const gt = useGT();
  const { scope, targets, target } = useSettingsScope();
  const { environments } = useEnvironments();
  const representativeConfig = target
    ? environments.find((environment) => environment.environmentId === target.environmentId)
        ?.serverConfig
    : undefined;
  const settings = target?.settings ?? DEFAULT_SERVER_SETTINGS;
  const representativeMember = target ? scopedSettingsTargetMember(scope, target) : undefined;
  const project = useProjectActions(
    representativeMember?.environmentId ?? EnvironmentId.make("none"),
    representativeMember ?? null,
    settings,
  );
  const actions = representativeMember
    ? project.actions
    : { saved: settings.defaultProjectScripts, file: [], scripts: settings.defaultProjectScripts };
  const keybindings = representativeConfig?.keybindings ?? DEFAULT_RESOLVED_KEYBINDINGS;
  const stored = targets.map((candidate) =>
    JSON.stringify([
      candidate.settings.defaultProjectScripts,
      candidate.projectId === null
        ? []
        : (candidate.settings.projectSettingsOverrides[candidate.projectId]?.disabledFileScripts ??
          []),
    ]),
  );
  const mixed = new Set(stored).size > 1;
  const empty = !mixed && actions.scripts.length === 0 && actions.file.length === 0;
  const [request, setRequest] = useState<ProjectScriptEditorRequest | null>(null);
  const { saving, reset, remove, submit, turnOn } = useProjectScriptSettings(
    targets.flatMap((candidate) => {
      const environment = environments.find(
        (entry) => entry.environmentId === candidate.environmentId,
      );
      if (!environment?.serverConfig) return [];
      const member = scopedSettingsTargetMember(scope, candidate);
      return [
        {
          environmentId: candidate.environmentId,
          settings: environment.serverConfig.settings,
          keybindings: environment.serverConfig.keybindings,
          ...(member ? { project: member } : {}),
        },
      ];
    }),
    actions.file,
  );

  const isEnvironmentScope = scope.kind !== "project" && scope.kind !== "checkout";
  const actionsLock = useSettingsControlLock({
    serverScoped: true,
    settingKeys: ACTION_SETTING_KEYS,
  });
  return (
    <SettingsSection
      id="project-actions"
      title={isEnvironmentScope ? gt`Default actions` : gt`Actions`}
      description={
        isEnvironmentScope
          ? gt`Inherited by every project on this environment unless overridden.`
          : undefined
      }
    >
      {mixed ? (
        <SettingsRow
          title={gt`Different actions across checkouts`}
          description={gt`Narrow the selection above to one checkout to edit its list. Adding an action here adds it to every selected checkout.`}
        />
      ) : (
        <ProjectActionsList
          actions={actions}
          keybindings={keybindings}
          disabled={saving || actionsLock.reason !== undefined}
          onEdit={(script) => setRequest(editorRequestForScript(script, keybindings, actions))}
          onTurnOff={(script) => void remove(script.id)}
          onTurnOn={(action) => void turnOn(action)}
        />
      )}
      <SettingsRow
        serverScoped
        settingKeys={ACTION_SETTING_KEYS}
        mixed={mixed}
        title={empty ? <T>No actions configured.</T> : gt`Add action`}
        description={
          isEnvironmentScope
            ? gt`Runs in each project's checkout or worktree, with an optional shortcut.`
            : gt`Runs in this checkout or its worktree, with an optional shortcut.`
        }
        onResetOverride={() => void reset()}
        control={
          <Button
            size="sm"
            variant="outline"
            disabled={saving || actionsLock.reason !== undefined || targets.length === 0}
            onClick={() => setRequest({ scriptId: null, initial: EMPTY_PROJECT_SCRIPT_INPUT })}
          >
            <PlusIcon className="size-3.5" />
            {empty ? gt`Add action` : gt({ context: "verb, adds a project action" })`Add`}
          </Button>
        }
      />
      {project.fileStatus === "invalid" ? (
        <SettingsRow
          title={gt`supaterm.json is invalid`}
          description={gt`A supaterm.json exists in this checkout but fails to parse, so every action and icon it declares is ignored. Check the JSON syntax and icon values.`}
          className="text-warning"
        />
      ) : null}
      {target && (
        <ProjectScriptEditorDialog
          environmentId={target.environmentId}
          editScope={AuthSettingsWriteScope}
          request={request}
          scripts={actions.scripts}
          onSubmit={submit}
          onDelete={(id) => void remove(id)}
          onClose={() => setRequest(null)}
        />
      )}
    </SettingsSection>
  );
}
