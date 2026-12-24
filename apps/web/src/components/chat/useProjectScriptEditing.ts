import { AuthSettingsWriteScope, EnvironmentAuthorizationError } from "@supaterm/contracts/auth";
import type { ProjectId, EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { KeybindingCommand } from "@supaterm/contracts/keybindings";
import type { ServerSettings } from "@supaterm/contracts/settings";
import type { UnifiedSettings } from "@supaterm/contracts/settings";
import {
  isAtomCommandInterrupted,
  mapAtomCommandResult,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import {
  nextProjectScriptId,
  type ProjectActions,
  savedProjectScripts,
} from "@supaterm/shared/projectScripts";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  decodeProjectScriptKeybindingRule,
  keybindingValueForCommand,
} from "../../lib/projectScriptKeybindings";
import {
  buildProjectScript,
  commandForProjectScript,
  projectActionOverridesForWrite,
  projectScriptIdFromCommand,
  projectScriptIdsInEnvironment,
  type StoredProjectActions,
  storedProjectActions,
  withoutAction,
  withSavedAction,
} from "../../projectScripts";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useProjects } from "../../state/entities";
import { type NewProjectScriptInput } from "../ProjectScriptsControl";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { msg, useMessages } from "gt-react";

/** Write script settings before reconciling shortcuts in environment keybindings. */
export function useProjectScriptEditing(input: {
  readonly environmentId: EnvironmentId;
  readonly project: EnvironmentProject | null;
  readonly settings: UnifiedSettings;
  readonly fileActions: ProjectActions["file"];
}) {
  const m = useMessages();
  const { environmentId, project, fileActions } = input;
  const allProjects = useProjects();
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const acknowledged = useRef<{
    environmentId: EnvironmentId;
    streamed: ServerSettings | null;
    settings: ServerSettings;
  } | null>(null);
  // Each change starts from the last one's saved list, so quick imports do not overwrite each other.
  const enqueue = <A>(run: () => Promise<A>): Promise<A> => {
    const next = queue.current.then(run);
    queue.current = next.catch(() => undefined);
    return next;
  };
  const latestSettings = () => {
    const streamed = appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));
    const saved = acknowledged.current;
    // Keep the acknowledged write until the config stream catches up with the RPC reply.
    if (saved?.environmentId === environmentId && saved.streamed === streamed) {
      return saved.settings;
    }
    return streamed ?? input.settings;
  };
  const updateProjectScriptSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  const upsertKeybinding = useAtomCommand(serverEnvironment.upsertKeybinding, {
    reportFailure: false,
  });
  const removeKeybinding = useAtomCommand(serverEnvironment.removeKeybinding, {
    reportFailure: false,
  });
  const persistProjectScripts = async (input: {
    settings: ServerSettings;
    projectId: ProjectId;
    stored: StoredProjectActions;
    next: StoredProjectActions;
    keybinding: NewProjectScriptInput["keybinding"];
    keybindingCommand: KeybindingCommand | null;
    creating?: true;
    onSettingsSaved?: () => void;
  }): Promise<AtomCommandResult<void, unknown>> => {
    const { settings, stored, next } = input;
    const serverConfig = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    const previousKeybinding = keybindingValueForCommand(
      serverConfig?.keybindings ?? [],
      input.keybindingCommand,
    );
    const isDeletingScript = !next.scripts.some(
      (script) => commandForProjectScript(script.id) === input.keybindingCommand,
    );
    const changesKeybinding =
      input.keybinding !== undefined &&
      (input.keybinding?.trim() || null) !== previousKeybinding &&
      (!isDeletingScript || readEnvironmentScope(environmentId, AuthSettingsWriteScope));
    if (changesKeybinding && !readEnvironmentScope(environmentId, AuthSettingsWriteScope)) {
      return AsyncResult.failure(
        Cause.fail(
          new EnvironmentAuthorizationError({
            requiredScope: AuthSettingsWriteScope,
            message: m(msg("This connection cannot change keyboard shortcuts.")),
          }),
        ),
      );
    }
    const keybindingRule = changesKeybinding
      ? decodeProjectScriptKeybindingRule({
          keybinding: input.keybinding,
          command: input.keybindingCommand,
        })
      : null;
    const settingsResult = await updateProjectScriptSettings({
      environmentId,
      input: {
        patch: {
          projectSettingsOverrides: {
            [input.projectId]: projectActionOverridesForWrite(
              settings,
              input.projectId,
              stored,
              next,
            ),
          },
        },
      },
    });
    if (settingsResult._tag === "Success") {
      acknowledged.current = {
        environmentId,
        streamed: appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId)),
        settings: settingsResult.value,
      };
    }
    const updateResult = mapAtomCommandResult(settingsResult, () => undefined);
    if (updateResult._tag === "Failure") {
      return updateResult;
    }

    input.onSettingsSaved?.();
    if (!changesKeybinding) return updateResult;
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) {
      return AsyncResult.failure(
        Cause.fail(
          new EnvironmentAuthorizationError({
            requiredScope: AuthSettingsWriteScope,
            message: isDeletingScript
              ? "The script was deleted, but its keyboard shortcut could not be removed because permission changed."
              : "The script was saved, but this connection can no longer change keyboard shortcuts.",
          }),
        ),
      );
    }

    const scriptId = input.keybindingCommand
      ? projectScriptIdFromCommand(input.keybindingCommand)
      : null;
    if (!keybindingRule && input.creating) return updateResult;
    const retainedElsewhere =
      !next.scripts.some((script) => script.id === scriptId) &&
      (settings.defaultProjectScripts.some((script) => script.id === scriptId) ||
        Object.entries(settings.projectSettingsOverrides).some(
          ([projectId, entry]) =>
            projectId !== input.projectId &&
            entry.defaultProjectScripts?.some((script) => script.id === scriptId),
        ) ||
        allProjects.some(
          (other) =>
            other.environmentId === environmentId &&
            other.id !== input.projectId &&
            savedProjectScripts(settings, other).some((script) => script.id === scriptId),
        ));
    if (!keybindingRule && retainedElsewhere) return updateResult;

    const previousRules = (serverConfig?.keybindings ?? []).flatMap((binding) => {
      if (binding.command !== input.keybindingCommand || binding.whenAst) return [];
      const previous = decodeProjectScriptKeybindingRule({
        keybinding: keybindingValueForCommand([binding], input.keybindingCommand),
        command: input.keybindingCommand,
      });
      return previous ? [previous] : [];
    });
    const previous = previousRules.at(-1);
    for (const rule of keybindingRule ? previousRules.slice(0, -1) : previousRules) {
      const result = await removeKeybinding({ environmentId, input: rule });
      if (result._tag === "Failure") return mapAtomCommandResult(result, () => undefined);
    }
    return keybindingRule
      ? mapAtomCommandResult(
          await upsertKeybinding({
            environmentId,
            input:
              previous && previous.key !== keybindingRule.key
                ? { ...keybindingRule, replace: previous }
                : keybindingRule,
          }),
          () => undefined,
        )
      : updateResult;
  };
  const saveProjectScript = async (
    input: NewProjectScriptInput,
    onActionCreated?: (scriptId: string) => void,
  ): Promise<AtomCommandResult<void, unknown>> => {
    if (!project) {
      return AsyncResult.success(undefined);
    }
    const settings = latestSettings();
    const stored = storedProjectActions(settings, project);
    const nextId = nextProjectScriptId(input.name, [
      ...fileActions.map((action) => action.script.id),
      ...projectScriptIdsInEnvironment(
        settings,
        allProjects.filter((other) => other.environmentId === environmentId),
      ),
    ]);

    return persistProjectScripts({
      settings,
      projectId: project.id,
      stored,
      next: withSavedAction(stored, fileActions, buildProjectScript(nextId, input), input),
      keybinding: input.keybinding,
      keybindingCommand: commandForProjectScript(nextId),
      creating: true,
      // The editor needs the ID even if writing the shortcut fails.
      onSettingsSaved: () => onActionCreated?.(nextId),
    });
  };
  const updateProjectScript = async (
    scriptId: string,
    input: NewProjectScriptInput,
    retryingCreation = false,
  ): Promise<AtomCommandResult<void, unknown>> => {
    if (!project) {
      return AsyncResult.success(undefined);
    }
    const settings = latestSettings();
    const stored = storedProjectActions(settings, project);
    const exists =
      stored.scripts.some((script) => script.id === scriptId) ||
      fileActions.some((action) => action.status === "on" && action.script.id === scriptId);
    // A retry has a confirmed ID even if the settings subscription is still behind.
    if (!exists && !retryingCreation) {
      return AsyncResult.failure(Cause.fail(new Error(m(msg("Script not found.")))));
    }

    return persistProjectScripts({
      settings,
      projectId: project.id,
      stored,
      next: withSavedAction(stored, fileActions, buildProjectScript(scriptId, input), input),
      keybinding: input.keybinding,
      keybindingCommand: commandForProjectScript(scriptId),
    });
  };
  const deleteProjectScript = async (
    scriptId: string,
  ): Promise<AtomCommandResult<void, unknown>> => {
    if (!project) {
      return AsyncResult.success(undefined);
    }
    const settings = latestSettings();
    const stored = storedProjectActions(settings, project);
    const saved = stored.scripts.find((script) => script.id === scriptId);
    const name =
      saved?.name ?? fileActions.find((action) => action.script.id === scriptId)?.script.name;

    const result = await persistProjectScripts({
      settings,
      projectId: project.id,
      stored,
      next: withoutAction(stored, fileActions, scriptId),
      // Turning one of the file's actions back on brings its shortcut with it.
      keybinding: saved ? null : undefined,
      keybindingCommand: commandForProjectScript(scriptId),
    });
    if (result._tag === "Success") {
      const label = name ?? m(msg({ context: "fallback name of a deleted action" })`Unknown`);
      toastManager.add({
        type: "success",
        title: saved
          ? m(msg`Deleted action "${{ name: label }}"`)
          : m(msg`Turned off "${{ name: label }}" for this project`),
      });
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not delete action")),
          description:
            error instanceof Error ? error.message : m(msg("An unexpected error occurred.")),
        }),
      );
    }
    return result;
  };
  return {
    saveProjectScript: useStableCallback((...args: Parameters<typeof saveProjectScript>) =>
      enqueue(() => saveProjectScript(...args)),
    ),
    updateProjectScript: useStableCallback((...args: Parameters<typeof updateProjectScript>) =>
      enqueue(() => updateProjectScript(...args)),
    ),
    deleteProjectScript: useStableCallback((...args: Parameters<typeof deleteProjectScript>) =>
      enqueue(() => deleteProjectScript(...args)),
    ),
  };
}
