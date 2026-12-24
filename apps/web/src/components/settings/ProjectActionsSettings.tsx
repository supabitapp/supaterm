import { scopedSettingsTargetMember } from "./scopedSettings";
import {
  AuthFilesystemReadScope,
  AuthSettingsWriteScope,
  EnvironmentId,
  type ProjectScript,
} from "@supaterm/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@supaterm/shared/keybindings";
import { PlusIcon } from "@supaterm/icons";
import { useState } from "react";
import { type ProjectFileAction, resolveProjectActions } from "@supaterm/shared/projectScripts";
import { useSupatermProjectFileState } from "../../hooks/useSupatermProjectFileScripts";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentsDenyingScope } from "../../state/session";
import {
  EMPTY_PROJECT_SCRIPT_INPUT,
  editorRequestForScript,
  ProjectScriptEditorDialog,
  type ProjectScriptEditorRequest,
} from "../projectScriptEditor";
import { Button } from "../ui/button";
import { FileActionsList, SavedActionsList } from "./ProjectActionsList";
import { useProjectActionApprovals } from "./useProjectActionApprovals";
import { useProjectScriptSettings } from "./useProjectScriptSettings";
import {
  SettingsInertControl,
  SettingsRow,
  SettingsSection,
  useSettingsControlLock,
} from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { part, plural, T, useGT } from "gt-react";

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
  const unreadableIds = useEnvironmentsDenyingScope(targets, AuthFilesystemReadScope);
  const unreadable = [
    ...new Set(
      actionTargets.flatMap(({ candidate, member }) =>
        member && unreadableIds.has(candidate.environmentId) ? [candidate.label] : [],
      ),
    ),
  ].join(", ");
  const mixed = new Set(actionTargets.map((entry) => JSON.stringify(entry.actions))).size > 1;
  const showsFileActions = !mixed && actions.file.some((action) => action.status !== "replaced");
  const empty = !mixed && actions.saved.length === 0;
  const mixedNotice = mixed && !unreadable;
  const [request, setRequest] = useState<ProjectScriptEditorRequest | null>(null);
  const { saving, reset, remove, submit, turnOn } = useProjectScriptSettings(
    actionTargets.map(({ candidate, config, member, actions: { file } }) => ({
      environmentId: candidate.environmentId,
      settings: config.settings,
      keybindings: config.keybindings,
      ...(member ? { project: member } : {}),
      fileActions: unreadableIds.has(candidate.environmentId) ? null : file,
    })),
  );

  const { status: fileStatus } = useSupatermProjectFileState(
    shown?.member?.environmentId ?? EnvironmentId.make("none"),
    shown?.member?.workspaceRoot ?? null,
  );
  const approvals = useProjectActionApprovals(
    actionTargets.flatMap(({ candidate, member, actions: { file } }) =>
      member
        ? [
            {
              environmentId: candidate.environmentId,
              label: candidate.label,
              projectId: member.id,
              file,
            },
          ]
        : [],
    ),
  );
  const isEnvironmentScope = scope.kind !== "project" && scope.kind !== "checkout";
  const actionsLock = useSettingsControlLock({
    serverScoped: true,
    settingKeys: ACTION_SETTING_KEYS,
  });
  const listProps = {
    actions,
    keybindings,
    disabled: saving,
    lockedReason: actionsLock.reason,
    onEdit: (script: ProjectScript) =>
      setRequest(editorRequestForScript(script, keybindings, actions)),
    onTurnOn: (action: ProjectFileAction) => void turnOn(action),
  };
  // Until the approvals load, the switches would say that unapproved actions run.
  const showsFileSection =
    fileStatus === "invalid" ||
    unreadable !== "" ||
    approvals.pendingCount > 0 ||
    approvals.failed ||
    (showsFileActions && !approvals.loading);
  const addAction = (
    <Button
      size="sm"
      variant="outline"
      disabled={saving || targets.length === 0}
      onClick={() => setRequest({ scriptId: null, initial: EMPTY_PROJECT_SCRIPT_INPUT })}
    >
      <PlusIcon className="size-3.5" />
      {gt`Add action`}
    </Button>
  );
  return (
    <>
      {showsFileSection ? (
        <SettingsSection id="project-file-actions" title={gt`Actions from supaterm.json`}>
          {approvals.pendingCount > 0 ? (
            <SettingsRow
              title={gt`${plural({ count: approvals.pendingCount }, { one: part`${{ count: approvals.pendingCount }} action needs your approval`, other: part`${{ count: approvals.pendingCount }} actions need your approval` })}`}
              description={
                approvals.blockedOn
                  ? gt`This connection cannot approve commands on ${{ environments: approvals.blockedOn }}. Use a client that can use its terminal.`
                  : gt`Supaterm asks before a repository's commands run automatically.`
              }
              control={
                <Button
                  size="sm"
                  disabled={!approvals.canApprove}
                  onClick={() => void approvals.review()}
                >
                  <T context="verb, opens the question whether a project's actions may run">
                    Approve…
                  </T>
                </Button>
              }
            />
          ) : null}
          {approvals.failed ? (
            <SettingsRow
              title={gt`Couldn't check which actions are approved`}
              control={
                <Button size="sm" variant="outline" onClick={approvals.refresh}>
                  <T>Retry</T>
                </Button>
              }
            />
          ) : null}
          {showsFileActions ? (
            <FileActionsList
              {...listProps}
              onTurnOff={(script) => void remove(script.id)}
              approvalOf={approvals.approvalOf}
            />
          ) : null}
          {unreadable ? (
            <SettingsRow
              title={gt`Can't read supaterm.json on ${{ environments: unreadable }}`}
              description={
                actionTargets.length > 1
                  ? gt`This connection lacks permission to read files there. Select one checkout above to edit its actions.`
                  : gt`This connection lacks permission to read files there.`
              }
            />
          ) : null}
          {fileStatus === "invalid" ? (
            <SettingsRow
              title={
                <span className="text-warning-foreground">{gt`supaterm.json is invalid`}</span>
              }
              description={gt`A supaterm.json exists in this checkout but fails to parse, so every action and icon it declares is ignored. Check the JSON syntax and icon values.`}
            />
          ) : null}
        </SettingsSection>
      ) : null}
      <SettingsSection
        id="project-actions"
        title={
          isEnvironmentScope
            ? gt`Default actions`
            : showsFileSection
              ? gt`Your actions`
              : gt`Actions`
        }
        description={
          isEnvironmentScope
            ? gt`Inherited by every project on this environment unless overridden.`
            : undefined
        }
        headerAction={
          actionsLock.reason === undefined ? (
            addAction
          ) : (
            <SettingsInertControl reason={actionsLock.reason}>{addAction}</SettingsInertControl>
          )
        }
      >
        {mixed ? null : <SavedActionsList {...listProps} />}
        <SettingsRow
          serverScoped
          settingKeys={ACTION_SETTING_KEYS}
          mixed={mixed}
          className={mixedNotice ? undefined : "py-1.5"}
          title={
            mixedNotice ? (
              gt`Different actions across checkouts`
            ) : (
              <span className="block text-pretty text-sm font-normal leading-normal text-muted-foreground sm:text-xs">
                {isEnvironmentScope ? (
                  empty ? (
                    <T>
                      No actions yet. An action runs a command in each project’s checkout or
                      worktree, with an optional shortcut.
                    </T>
                  ) : (
                    <T>
                      Actions run in each project’s checkout or worktree, with an optional shortcut.
                    </T>
                  )
                ) : empty ? (
                  <T>
                    No actions yet. An action runs a command in this checkout or its worktree, with
                    an optional shortcut.
                  </T>
                ) : (
                  <T>Actions run in this checkout or its worktree, with an optional shortcut.</T>
                )}
              </span>
            )
          }
          description={
            mixedNotice
              ? gt`Narrow the selection above to one checkout to edit its list. Adding an action here adds it to every selected checkout.`
              : undefined
          }
          onResetOverride={() => void reset()}
        />
      </SettingsSection>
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
    </>
  );
}
