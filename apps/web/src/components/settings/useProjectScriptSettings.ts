import { EnvironmentAuthorizationError } from "@supaterm/contracts/auth";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import type { ProjectScript } from "@supaterm/contracts/project";
import {
  requiredScopesForServerSettingsPatch,
  type ServerSettingsPatch,
  type ServerSettings,
} from "@supaterm/contracts/settings";
import { readEnvironmentScope } from "../../state/session";
import {
  isAtomCommandInterrupted,
  mapAtomCommandResult,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import {
  nextProjectScriptId,
  type ProjectActions,
  type ProjectFileAction,
  savedProjectScripts,
} from "@supaterm/shared/projectScripts";
import { clearProjectSettingsOverrides } from "@supaterm/shared/projectSettings";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef, useState } from "react";

import {
  decodeProjectScriptKeybindingRule,
  keybindingValueForCommand,
} from "../../lib/projectScriptKeybindings";
import {
  buildProjectScript,
  commandForProjectScript,
  projectActionOverridesForWrite,
  type StoredProjectActions,
  storedProjectActions,
  withFileAction,
  withoutAction,
  withSavedAction,
} from "../../projectScripts";
import { useProjects } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { NewProjectScriptInput } from "../projectScriptEditor";
import { toastManager } from "../ui/toast";
import { msg, type M, useMessages } from "gt-react";

function reportScriptFailure(result: AtomCommandResult<unknown, unknown>, m: M) {
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: m(msg("Failed to save project actions")),
      description: error instanceof Error ? error.message : m(msg("An error occurred.")),
    });
  }
  return mapAtomCommandResult(result, () => undefined);
}

interface ActionsTarget {
  environmentId: EnvironmentId;
  settings: ServerSettings;
  keybindings: ResolvedKeybindingsConfig;
  project?: { id: ProjectId; scripts: readonly ProjectScript[] };
  /** What this target's own checkout declares; null when this connection may not read it. */
  fileActions: ProjectActions["file"] | null;
}

type ActionsTransform = (
  stored: StoredProjectActions,
  file: ProjectActions["file"] | null,
) => StoredProjectActions | null;

function planTarget(
  { project, fileActions }: ActionsTarget,
  settings: ServerSettings,
  transform: ActionsTransform,
) {
  const stored = project
    ? storedProjectActions(settings, project)
    : { scripts: settings.defaultProjectScripts, disabledFileScripts: [] };
  const next = transform(stored, fileActions);
  const patch: ServerSettingsPatch = !project
    ? { defaultProjectScripts: next?.scripts ?? [] }
    : next === null
      ? {
          projectSettingsOverrides: {
            [project.id]: clearProjectSettingsOverrides(settings, project.id, [
              "defaultProjectScripts",
            ]),
          },
        }
      : {
          projectSettingsOverrides: {
            [project.id]: projectActionOverridesForWrite(settings, project.id, stored, next),
          },
        };
  return { current: stored.scripts, nextScripts: next?.scripts, patch };
}

/** `prune` drops the shortcuts of actions that are gone; an undefined `keybinding` was not edited. */
type ShortcutChange =
  | "keep"
  | "prune"
  | { readonly scriptId: string; readonly keybinding: string | null | undefined };

export function useProjectScriptSettings(targets: readonly ActionsTarget[]) {
  const m = useMessages();
  const projects = useProjects();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, "project actions update");
  const upsertKeybinding = useAtomCommand(
    serverEnvironment.upsertKeybinding,
    "action shortcut update",
  );
  const removeKeybinding = useAtomCommand(
    serverEnvironment.removeKeybinding,
    "action shortcut removal",
  );

  async function persist(
    transform: ActionsTransform,
    shortcuts: ShortcutChange,
    onSettingsSaved?: () => void,
  ): Promise<AtomCommandResult<void, unknown>> {
    if (savingRef.current || targets.length === 0) {
      const message = m(msg("No available machine, or another action change is saving."));
      toastManager.add({
        type: "error",
        title: m(msg("Actions not saved")),
        description: message,
      });
      return AsyncResult.failure(Cause.fail(new Error(message)));
    }
    // Asked of every target first: one refusing midway would leave the others changed.
    const [missingScope] = targets.flatMap((target) =>
      requiredScopesForServerSettingsPatch(
        planTarget(target, target.settings, transform).patch,
        target.settings,
      ).filter((scope) => !readEnvironmentScope(target.environmentId, scope)),
    );
    if (missingScope !== undefined) {
      return reportScriptFailure(
        AsyncResult.failure(
          Cause.fail(
            new EnvironmentAuthorizationError({
              requiredScope: missingScope,
              message: m(msg("This connection cannot change environment settings.")),
            }),
          ),
        ),
        m,
      );
    }
    savingRef.current = true;
    setSaving(true);
    return writeTargets(transform, shortcuts, onSettingsSaved).finally(() => {
      savingRef.current = false;
      setSaving(false);
    });
  }

  async function writeTargets(
    transform: ActionsTransform,
    shortcuts: ShortcutChange,
    onSettingsSaved: (() => void) | undefined,
  ): Promise<AtomCommandResult<void, unknown>> {
    const savedSettings = new Map<EnvironmentId, ServerSettings>();
    for (const target of targets) {
      const { environmentId, fileActions, keybindings, project } = target;
      let settings = savedSettings.get(environmentId) ?? target.settings;
      const { current, nextScripts, patch } = planTarget(target, settings, transform);
      const effectiveScripts = nextScripts ?? settings.defaultProjectScripts;
      const result = await updateSettings({ environmentId, input: { patch } });
      if (result._tag === "Failure") return reportScriptFailure(result, m);
      settings = result.value;
      savedSettings.set(environmentId, settings);
      onSettingsSaved?.();
      // An action the file declares keeps its shortcut when it takes over from its saved copy.
      const changedIds =
        shortcuts === "prune"
          ? current
              .filter(
                (script) =>
                  !effectiveScripts.some((next) => next.id === script.id) &&
                  !fileActions?.some(
                    (action) => action.status === "replaced" && action.savedId === script.id,
                  ),
              )
              .map((script) => script.id)
          : shortcuts === "keep" || shortcuts.keybinding === undefined
            ? []
            : [shortcuts.scriptId];
      const keybinding = typeof shortcuts === "string" ? null : shortcuts.keybinding;
      for (const id of changedIds) {
        const command = commandForProjectScript(id);
        const previousValue = keybindingValueForCommand(keybindings, command);
        const previous = previousValue
          ? decodeProjectScriptKeybindingRule({ keybinding: previousValue, command })
          : null;
        const rule = decodeProjectScriptKeybindingRule({ keybinding, command });
        const retainedElsewhere =
          !nextScripts?.some((script) => script.id === id) &&
          ((project && settings.defaultProjectScripts.some((script) => script.id === id)) ||
            Object.entries(settings.projectSettingsOverrides).some(
              ([projectId, entry]) =>
                projectId !== project?.id &&
                entry.defaultProjectScripts?.some((script) => script.id === id),
            ) ||
            projects.some(
              (other) =>
                other.environmentId === environmentId &&
                other.id !== project?.id &&
                savedProjectScripts(settings, other).some((script) => script.id === id),
            ));
        const bindingResult = rule
          ? await upsertKeybinding({
              environmentId,
              input: previous && previous.key !== rule.key ? { ...rule, replace: previous } : rule,
            })
          : previous && !retainedElsewhere
            ? await removeKeybinding({ environmentId, input: previous })
            : null;
        if (bindingResult?._tag === "Failure") return reportScriptFailure(bindingResult, m);
      }
    }
    return AsyncResult.success(undefined);
  }

  const saves =
    (scriptId: string) =>
    ({ settings, project }: (typeof targets)[number]) =>
      (project ? savedProjectScripts(settings, project) : settings.defaultProjectScripts).some(
        (script) => script.id === scriptId,
      );

  function submit(
    scriptId: string | null,
    input: NewProjectScriptInput,
    onActionCreated?: (scriptId: string) => void,
    retryingCreation = false,
  ) {
    const existingIds = [
      ...targets.flatMap(({ fileActions }) =>
        (fileActions ?? []).map((action) => action.script.id),
      ),
      ...projects.flatMap((project) => project.scripts.map((script) => script.id)),
      ...targets.flatMap(({ settings, project }) =>
        [
          ...settings.defaultProjectScripts,
          ...Object.values(settings.projectSettingsOverrides).flatMap(
            (entry) => entry.defaultProjectScripts ?? [],
          ),
          ...(project?.scripts ?? []),
        ].map((script) => script.id),
      ),
    ];
    const id = scriptId ?? nextProjectScriptId(input.name, existingIds);
    const next = buildProjectScript(id, input);
    const creating = scriptId === null || retryingCreation;
    // Another window may have deleted the action since the editor opened.
    const missing =
      !creating &&
      !targets.every(
        (target) =>
          saves(id)(target) ||
          target.fileActions?.some((action) => action.status === "on" && action.script.id === id),
      );
    if (missing) {
      return Promise.resolve(
        reportScriptFailure(
          AsyncResult.failure(Cause.fail(new Error(m(msg("Script not found."))))),
          m,
        ),
      );
    }
    return persist(
      (stored, file) => withSavedAction(stored, file ?? [], next, input),
      { scriptId: id, keybinding: input.keybinding },
      creating ? () => onActionCreated?.(id) : undefined,
    );
  }

  function remove(scriptId: string) {
    return persist(
      (stored, file) => withoutAction(stored, file, scriptId),
      // Turning one of the file's actions back on brings its shortcut with it.
      targets.some(saves(scriptId)) ? { scriptId, keybinding: null } : "keep",
    );
  }

  return {
    saving,
    submit,
    remove,
    reset: () => persist(() => null, "prune"),
    turnOn: (action: ProjectFileAction) =>
      persist((stored, file) => withFileAction(stored, file ?? [], action.script.name), "keep"),
  };
}
