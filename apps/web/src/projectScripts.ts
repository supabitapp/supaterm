import type { ProjectId } from "@supaterm/contracts/baseSchemas";
import {
  SCRIPT_RUN_COMMAND_PATTERN,
  type KeybindingCommand,
} from "@supaterm/contracts/keybindings";
import type { ProjectScript } from "@supaterm/contracts/project";
import type { ProjectSettingsOverrides, ServerSettings } from "@supaterm/contracts/settings";
import type { ProjectScriptTrigger } from "@supaterm/contracts/workspaceFolders";
import {
  type ProjectFileAction,
  replacesFileScript,
  savedProjectScripts,
} from "@supaterm/shared/projectScripts";
import { projectSettingsOverridesForWrite } from "@supaterm/shared/projectSettings";
import * as Schema from "effect/Schema";
const isScriptRunCommand = Schema.is(SCRIPT_RUN_COMMAND_PATTERN);

export interface ProjectScriptInput {
  readonly name: ProjectScript["name"];
  readonly command: ProjectScript["command"];
  readonly icon: ProjectScript["icon"];
  readonly runOnWorktreeCreate: ProjectScript["runOnWorktreeCreate"];
  readonly waitForSetup: boolean;
  readonly runOnDone: boolean;
  readonly stopOnDone?: boolean;
  readonly previewUrl: Exclude<ProjectScript["previewUrl"], undefined> | null;
  readonly autoOpenPreview: boolean;
}

export function buildProjectScript(id: string, input: ProjectScriptInput): ProjectScript {
  return {
    id,
    name: input.name,
    command: input.command,
    icon: input.icon,
    runOnWorktreeCreate: input.runOnWorktreeCreate,
    ...(input.runOnWorktreeCreate && input.waitForSetup ? { async: false } : {}),
    ...(input.runOnDone ? { runOnDone: true } : {}),
    ...(input.stopOnDone ? { stopOnDone: true } : {}),
    ...(input.previewUrl === null
      ? {}
      : {
          previewUrl: input.previewUrl,
          autoOpenPreview: input.autoOpenPreview,
        }),
  };
}

/**
 * A project runs at most one setup script and one done script, so saving a
 * script that claims either role takes it from the script that held it.
 */
export function releaseClaimedRoles(
  script: ProjectScript,
  saved: ProjectScriptInput,
): ProjectScript {
  const releaseSetup = saved.runOnWorktreeCreate && script.runOnWorktreeCreate;
  const releaseDone = saved.runOnDone && script.runOnDone === true;
  if (!releaseSetup && !releaseDone) return script;
  return {
    ...script,
    ...(releaseSetup ? { runOnWorktreeCreate: false } : {}),
    ...(releaseDone ? { runOnDone: false } : {}),
  };
}

/** When a script runs with nobody asking. */
export const projectScriptTriggers = (script: ProjectScript): readonly ProjectScriptTrigger[] => [
  ...(script.runOnWorktreeCreate ? (["setup"] as const) : []),
  ...(script.runOnDone ? (["done"] as const) : []),
];

export function commandForProjectScript(scriptId: string): KeybindingCommand | null {
  const command = `script.${scriptId}.run`;
  return isScriptRunCommand(command) ? command : null;
}

const [SCRIPT_RUN_PREFIX, , SCRIPT_RUN_SUFFIX] = SCRIPT_RUN_COMMAND_PATTERN.parts;

export function projectScriptIdFromCommand(command: string): string | null {
  const trimmed = command.trim();
  // Shortcut matching calls this on keystrokes, and the schema check is slow.
  if (!trimmed.startsWith(SCRIPT_RUN_PREFIX.literal) || !isScriptRunCommand(trimmed)) {
    return null;
  }
  return trimmed.slice(SCRIPT_RUN_PREFIX.literal.length, -SCRIPT_RUN_SUFFIX.literal.length);
}

/** Shortcuts are keyed by script id per environment, so new ids must avoid every project's. */
export function projectScriptIdsInEnvironment(
  settings: ServerSettings,
  environmentProjects: ReadonlyArray<{ id: ProjectId; scripts: readonly ProjectScript[] }>,
): string[] {
  return [
    ...settings.defaultProjectScripts,
    ...Object.values(settings.projectSettingsOverrides).flatMap(
      (entry) => entry.defaultProjectScripts ?? [],
    ),
    ...environmentProjects.flatMap((project) => savedProjectScripts(settings, project)),
  ].map((script) => script.id);
}

/** What a project stores about its actions: its own list, and the file's it turned off. */
export interface StoredProjectActions {
  readonly scripts: readonly ProjectScript[];
  readonly disabledFileScripts: readonly string[];
}

const withDisabled = (
  disabled: readonly string[],
  actions: readonly Pick<ProjectFileAction, "script">[],
) => [...new Set([...disabled, ...actions.map((action) => action.script.name)])];

const standsInFor = (scriptId: string) => (action: ProjectFileAction) =>
  action.status !== "off" && action.script.id === scriptId;

/**
 * Saves `script`, replacing the one with its id. Saving over an action from the file keeps a copy;
 * a copy that no longer resembles the original turns the original off, or both would show.
 */
export function withSavedAction(
  stored: StoredProjectActions,
  file: readonly ProjectFileAction[],
  script: ProjectScript,
  input: ProjectScriptInput,
): StoredProjectActions {
  const saved = stored.scripts.some((entry) => entry.id === script.id);
  const scripts = stored.scripts.map((entry) =>
    entry.id === script.id ? script : releaseClaimedRoles(entry, input),
  );
  const outgrown = file.filter(
    (action) => standsInFor(script.id)(action) && !replacesFileScript(script, action.script),
  );
  return {
    scripts: saved ? scripts : [...scripts, script],
    disabledFileScripts:
      outgrown.length === 0
        ? stored.disabledFileScripts
        : withDisabled(stored.disabledFileScripts, outgrown),
  };
}

/**
 * Removes an action for good: the file's version of it goes off, or it would take its place. With
 * a file this connection may not read (null), one by the same name is what it would replace.
 */
export function withoutAction(
  stored: StoredProjectActions,
  file: readonly ProjectFileAction[] | null,
  scriptId: string,
): StoredProjectActions {
  const replaced =
    file === null
      ? stored.scripts.filter((entry) => entry.id === scriptId).map((script) => ({ script }))
      : file.filter(standsInFor(scriptId));
  return {
    scripts: stored.scripts.some((entry) => entry.id === scriptId)
      ? stored.scripts.filter((entry) => entry.id !== scriptId)
      : stored.scripts,
    disabledFileScripts: withDisabled(stored.disabledFileScripts, replaced),
  };
}

/** Turns the file's version of an action on, dropping the saved copy that stands in for it. */
export function withFileAction(
  stored: StoredProjectActions,
  file: readonly ProjectFileAction[],
  name: string,
): StoredProjectActions {
  const action = file.find((entry) => entry.script.name === name);
  return {
    scripts:
      action?.status === "replaced"
        ? stored.scripts.filter((entry) => entry.id !== action.savedId)
        : stored.scripts,
    disabledFileScripts: stored.disabledFileScripts.filter(
      (entry) => entry.toLowerCase() !== name.toLowerCase(),
    ),
  };
}

export function storedProjectActions(
  settings: ServerSettings,
  project: { id: ProjectId; scripts: readonly ProjectScript[] },
): StoredProjectActions {
  return {
    scripts: savedProjectScripts(settings, project),
    disabledFileScripts: settings.projectSettingsOverrides[project.id]?.disabledFileScripts ?? [],
  };
}

/**
 * The project's override entry holding `next`. A list `next` left alone is not written, so turning
 * one of the file's actions off does not pin the environment's default actions to the project.
 */
export function projectActionOverridesForWrite(
  settings: ServerSettings,
  projectId: ProjectId,
  stored: StoredProjectActions,
  next: StoredProjectActions,
): ProjectSettingsOverrides {
  return {
    ...projectSettingsOverridesForWrite(settings, projectId),
    ...(next.scripts === stored.scripts ? {} : { defaultProjectScripts: next.scripts }),
    ...(next.disabledFileScripts.length === 0 && stored.disabledFileScripts.length === 0
      ? {}
      : { disabledFileScripts: next.disabledFileScripts }),
  };
}

export function primaryProjectScript(scripts: ReadonlyArray<ProjectScript>): ProjectScript | null {
  const regular = scripts.find((script) => !script.runOnWorktreeCreate && !script.runOnDone);
  return regular ?? scripts.find((script) => !script.runOnDone) ?? null;
}
