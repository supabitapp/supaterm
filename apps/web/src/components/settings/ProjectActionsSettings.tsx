import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { scopedSettingsTargetMember } from "./scopedSettings";
import { AuthSettingsWriteScope } from "@supaterm/contracts";
import { EnvironmentId, type SupatermProjectFileScript } from "@supaterm/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@supaterm/shared/keybindings";
import { ChevronDownIcon, PlusIcon } from "@supaterm/icons";
import { useState } from "react";
import { useSupatermProjectFileState } from "../../hooks/useSupatermProjectFileScripts";
import { useEnvironments } from "../../state/environments";
import {
  EMPTY_PROJECT_SCRIPT_INPUT,
  editorRequestForScript,
  ProjectScriptEditorDialog,
  ScriptIcon,
  type NewProjectScriptInput,
  type ProjectScriptEditorRequest,
} from "../projectScriptEditor";
import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { ProjectActionsList } from "./ProjectActionsList";
import { useProjectScriptSettings } from "./useProjectScriptSettings";
import {
  SettingsInertControl,
  SettingsRow,
  SettingsSection,
  useSettingsControlLock,
} from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { T, useGT, useMessages } from "gt-react";

const ACTION_SETTING_KEYS = ["defaultProjectScripts"] as const;

export function ProjectActionsSettings() {
  const m = useMessages();
  const gt = useGT();
  const { scope, targets, target } = useSettingsScope();
  const { environments } = useEnvironments();
  const representativeConfig = target
    ? environments.find((environment) => environment.environmentId === target.environmentId)
        ?.serverConfig
    : undefined;
  const scripts = target?.settings.defaultProjectScripts ?? [];
  const keybindings = representativeConfig?.keybindings ?? DEFAULT_RESOLVED_KEYBINDINGS;
  const mixed = targets.some(
    (candidate) =>
      JSON.stringify(candidate.settings.defaultProjectScripts) !== JSON.stringify(scripts),
  );
  const empty = !mixed && scripts.length === 0;
  const [request, setRequest] = useState<ProjectScriptEditorRequest | null>(null);
  const { saving, persist, submit } = useProjectScriptSettings(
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
  );

  const representativeMember = target ? scopedSettingsTargetMember(scope, target) : undefined;
  const supatermFile = useSupatermProjectFileState(
    representativeMember?.environmentId ?? EnvironmentId.make("none"),
    representativeMember?.workspaceRoot ?? null,
  );
  const importableScripts = supatermFile.scripts.filter(
    (fileScript) =>
      !scripts.some(
        (script) =>
          script.command === fileScript.command ||
          script.name.toLowerCase() === fileScript.name.toLowerCase(),
      ),
  );
  const importFileScript = async (fileScript: SupatermProjectFileScript) => {
    const payload: NewProjectScriptInput = {
      name: fileScript.name,
      command: fileScript.command,
      icon: fileScript.icon ?? "play",
      runOnWorktreeCreate: fileScript.runOnWorktreeCreate ?? false,
      waitForSetup: fileScript.runOnWorktreeCreate === true && fileScript.async === false,
      runOnDone: fileScript.runOnDone ?? false,
      stopOnDone: fileScript.stopOnDone ?? false,
      keybinding: null,
      previewUrl: fileScript.previewUrl ?? null,
      autoOpenPreview: fileScript.previewUrl ? (fileScript.autoOpenPreview ?? false) : false,
    };
    let createdScriptId: string | undefined;
    const result = await submit(null, payload, (id) => {
      createdScriptId = id;
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      setRequest({
        scriptId: null,
        initial: payload,
        ...(createdScriptId ? { createdScriptId } : {}),
        error:
          error instanceof Error
            ? (thrownErrorMessage(error, m) ?? error.message)
            : gt`Failed to import action.`,
      });
    }
  };

  const isEnvironmentScope = scope.kind !== "project" && scope.kind !== "checkout";
  const actionsLock = useSettingsControlLock({
    serverScoped: true,
    settingKeys: ACTION_SETTING_KEYS,
  });
  const importMenu =
    importableScripts.length > 0 ? (
      <Menu>
        <MenuTrigger
          render={
            <Button
              id="import-scripts"
              size="sm"
              variant="ghost"
              disabled={saving || actionsLock.reason !== undefined}
              type="button"
            />
          }
        >
          <T>Import scripts</T>
          <ChevronDownIcon className="size-3.5" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>
              <T>Import from supaterm.json</T>
            </MenuGroupLabel>
            <p className="px-2 pb-2 text-pretty text-sm text-muted-foreground">
              <T>Add actions declared by this checkout without editing them first.</T>
            </p>
          </MenuGroup>
          <MenuSeparator />
          {importableScripts.map((fileScript) => (
            <MenuItem
              key={`${fileScript.name} ${fileScript.command}`}
              onClick={() => void importFileScript(fileScript)}
            >
              <ScriptIcon icon={fileScript.icon ?? "play"} className="size-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div
                  dir={textDirection(fileScript.name)}
                  className="w-fit max-w-full truncate font-medium"
                >
                  {fileScript.name}
                </div>
                <div className="truncate font-mono text-muted-foreground">{fileScript.command}</div>
              </div>
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    ) : null;

  return (
    <SettingsSection
      id="project-actions"
      title={isEnvironmentScope ? gt`Default actions` : gt`Actions`}
      description={
        isEnvironmentScope
          ? gt`Inherited by every project on this environment unless overridden.`
          : undefined
      }
      headerAction={
        importMenu && actionsLock.reason !== undefined ? (
          <SettingsInertControl reason={actionsLock.reason}>{importMenu}</SettingsInertControl>
        ) : (
          importMenu
        )
      }
    >
      {mixed ? (
        <SettingsRow
          title={gt`Different actions across checkouts`}
          description={gt`Narrow the selection above to one checkout to edit its list. Adding an action here adds it to every selected checkout.`}
        />
      ) : (
        <ProjectActionsList
          scripts={scripts}
          keybindings={keybindings}
          disabled={saving || actionsLock.reason !== undefined}
          onEdit={(script) => setRequest(editorRequestForScript(script, keybindings))}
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
        onResetOverride={() => void persist(() => null)}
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
      {supatermFile.status === "invalid" ? (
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
          scripts={scripts}
          onSubmit={submit}
          onDelete={(id) =>
            void persist((current) => current.filter((script) => script.id !== id), id, null)
          }
          onClose={() => setRequest(null)}
        />
      )}
    </SettingsSection>
  );
}
