import { scopedSettingsTargetMember } from "./scopedSettings";
import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import { ensureProjectScriptsApproved } from "../../projectScriptsApproval";
import { revisionedQuery } from "@supaterm/client-runtime/state/revisionedQuery";
import { AuthSettingsWriteScope, EnvironmentId } from "@supaterm/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@supaterm/shared/keybindings";
import { PlusIcon } from "@supaterm/icons";
import { useState } from "react";
import { resolveProjectActions } from "@supaterm/shared/projectScripts";
import { useSupatermProjectFileState } from "../../hooks/useSupatermProjectFileScripts";
import { useEnvironments } from "../../state/environments";
import { filesystemEnvironment, useFilesystemReadAccess } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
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
  const actionTargets = targets.flatMap((candidate) => {
    const config = environments.find(
      (entry) => entry.environmentId === candidate.environmentId,
    )?.serverConfig;
    if (!config) return [];
    const member = scopedSettingsTargetMember(scope, candidate);
    const saved = candidate.settings.defaultProjectScripts;
    return [
      {
        candidate,
        config,
        member,
        actions: member
          ? resolveProjectActions({
              settings: candidate.settings,
              project: member,
              projectFile: candidate.projectFile,
              policy: config.managedPolicy,
            })
          : { saved, file: [], scripts: saved },
      },
    ];
  });
  const shown = actionTargets.find(({ candidate }) => candidate === target) ?? actionTargets[0];
  const actions = shown?.actions ?? { saved: [], file: [], scripts: [] };
  const keybindings = shown?.config.keybindings ?? DEFAULT_RESOLVED_KEYBINDINGS;
  const mixed = new Set(actionTargets.map((entry) => JSON.stringify(entry.actions))).size > 1;
  const empty = !mixed && actions.scripts.length === 0 && actions.file.length === 0;
  const [request, setRequest] = useState<ProjectScriptEditorRequest | null>(null);
  const { saving, reset, remove, submit, turnOn } = useProjectScriptSettings(
    actionTargets.map(({ candidate, config, member, actions: { file } }) => ({
      environmentId: candidate.environmentId,
      settings: config.settings,
      keybindings: config.keybindings,
      ...(member ? { project: member } : {}),
      fileActions: file,
    })),
  );

  const { status: fileStatus } = useSupatermProjectFileState(
    shown?.member?.environmentId ?? EnvironmentId.make("none"),
    shown?.member?.workspaceRoot ?? null,
  );
  const approvalEnvironmentId = shown?.member?.environmentId ?? EnvironmentId.make("none");
  const access = useFilesystemReadAccess(approvalEnvironmentId);
  const canApprove = useAtomValue(
    filesystemEnvironment.approveLayoutCommands.permissionAtom(approvalEnvironmentId),
  );
  // The declared text decides what is approved, so an edit to the file reads the approvals again.
  const approvals = useEnvironmentQuery(
    shown?.member && access.canReadFiles
      ? revisionedQuery(
          filesystemEnvironment.layoutCommands({
            environmentId: approvalEnvironmentId,
            input: { projectId: shown.member.id },
          }),
          JSON.stringify(actions.file),
        )
      : null,
  );
  const unapproved = (approvals.data?.projectScripts ?? []).filter((script) => !script.approved);
  const reviewScripts = async () => {
    for (const { candidate, member } of actionTargets) {
      if (member) {
        await ensureProjectScriptsApproved(scopeProjectRef(candidate.environmentId, member.id));
      }
    }
    approvals.refresh();
  };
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
          unapproved={unapproved.map((script) => script.name)}
        />
      )}
      {unapproved.length > 0 ? (
        <SettingsRow
          title={gt`Actions waiting for approval`}
          description={gt`Actions from supaterm.json that run by themselves are skipped until you approve them.`}
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={!canApprove}
              onClick={() => void reviewScripts()}
            >
              <T context="verb, opens the approval of a project's actions">Review</T>
            </Button>
          }
        />
      ) : null}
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
      {fileStatus === "invalid" ? (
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
