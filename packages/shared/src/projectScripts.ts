import type { ProjectId } from "@supaterm/contracts/baseSchemas";
import { MAX_SCRIPT_ID_LENGTH } from "@supaterm/contracts/keybindings";
import { isManagedSettingPath, type ManagedPolicySummary } from "@supaterm/contracts/managedPolicy";
import type { ProjectScript } from "@supaterm/contracts/project";
import type { ServerSettings } from "@supaterm/contracts/settings";
import type {
  SupatermProjectFile,
  SupatermProjectFileScript,
} from "@supaterm/contracts/supatermProjectFile";
import type { ProjectScriptTrigger } from "@supaterm/contracts/workspaceFolders";

type ProjectScriptSettings = Pick<
  ServerSettings,
  "defaultProjectScripts" | "projectSettingsOverrides" | "projectSettingsFolded"
>;

interface ProjectScriptOwner {
  readonly id: ProjectId;
  readonly scripts: readonly ProjectScript[];
}

/**
 * The project's override wins, then environment defaults. Until the project
 * aggregate's own scripts have been folded into `projectSettingsOverrides`,
 * they still count.
 */
export function savedProjectScripts(
  settings: ProjectScriptSettings,
  project: ProjectScriptOwner,
): readonly ProjectScript[] {
  const override = settings.projectSettingsOverrides[project.id]?.defaultProjectScripts;
  if (override !== undefined) return override;
  if (settings.projectSettingsFolded) return settings.defaultProjectScripts;
  return project.scripts.length > 0 ? project.scripts : settings.defaultProjectScripts;
}

const UNNAMED_SCRIPT_ID = "script";

function normalizeScriptId(value: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (cleaned.length <= MAX_SCRIPT_ID_LENGTH) return cleaned || UNNAMED_SCRIPT_ID;
  return cleaned.slice(0, MAX_SCRIPT_ID_LENGTH).replace(/-+$/g, "") || UNNAMED_SCRIPT_ID;
}

const suffixedId = (base: string, suffix: string) =>
  `${base.slice(0, MAX_SCRIPT_ID_LENGTH - suffix.length - 1)}-${suffix}`;

export function nextProjectScriptId(name: string, existingIds: Iterable<string>): string {
  const taken = new Set(existingIds);
  const baseId = normalizeScriptId(name);
  if (!taken.has(baseId)) return baseId;

  for (let suffix = 2; ; suffix += 1) {
    const candidate = suffixedId(baseId, String(suffix));
    if (!taken.has(candidate)) return candidate;
  }
}

const sameName = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** Whether `id` is one a saved action named `name` gets, suffix for a taken id included. */
const idComesFromName = (id: string, name: string) => {
  const base = normalizeScriptId(name);
  const suffix = /-(\d+)$/.exec(id)?.[1];
  return id === base || (suffix !== undefined && id === suffixedId(base, suffix));
};

/** An id no other name shares, for a declared action whose plain one is taken or says nothing. */
const distinctFileScriptId = (name: string) => {
  let hash = 0x811c9dc5;
  for (const character of name.toLowerCase()) {
    hash = Math.imul(hash ^ character.codePointAt(0)!, 0x01000193) >>> 0;
  }
  return suffixedId(normalizeScriptId(name), hash.toString(36));
};

/**
 * Whether a saved action stands in for one the file declares. A copy whose name and command were
 * both edited later still has the id its first name gave it, which its own name no longer explains.
 */
export function replacesFileScript(
  saved: Pick<ProjectScript, "id" | "name" | "command">,
  fileScript: Pick<SupatermProjectFileScript, "name" | "command">,
): boolean {
  return (
    saved.command === fileScript.command ||
    sameName(saved.name, fileScript.name) ||
    saved.id === distinctFileScriptId(fileScript.name) ||
    (normalizeScriptId(fileScript.name) !== UNNAMED_SCRIPT_ID &&
      idComesFromName(saved.id, fileScript.name) &&
      !idComesFromName(saved.id, saved.name))
  );
}

const fromFile = (id: string, script: SupatermProjectFileScript): ProjectScript => ({
  id,
  name: script.name,
  command: script.command,
  icon: script.icon ?? "play",
  runOnWorktreeCreate: script.runOnWorktreeCreate ?? false,
  ...(script.runOnWorktreeCreate && script.async === false ? { async: false } : {}),
  ...(script.runOnDone ? { runOnDone: true } : {}),
  ...(script.stopOnDone ? { stopOnDone: true } : {}),
  ...(script.previewUrl === undefined
    ? {}
    : { previewUrl: script.previewUrl, autoOpenPreview: script.autoOpenPreview ?? false }),
});

export type ProjectFileAction = { readonly script: ProjectScript } & (
  | { readonly status: "on" | "off" }
  | { readonly status: "replaced"; readonly savedId: string }
);

export interface ProjectActions {
  readonly saved: readonly ProjectScript[];
  /** The actions `supaterm.json` declares, one per name, in file order. */
  readonly file: readonly ProjectFileAction[];
  /** The actions in effect: the saved ones, then the file's that are on. */
  readonly scripts: readonly ProjectScript[];
}

/**
 * A project's saved actions plus those its `supaterm.json` declares. `projectFile` is the one in
 * the project's checkout, never a thread's worktree: a branch under review or an agent working in
 * the worktree must not choose what the host runs. A policy that locks project scripts names the
 * whole list, so the file adds nothing to it.
 */
export function resolveProjectActions(input: {
  readonly settings: ProjectScriptSettings;
  readonly project: ProjectScriptOwner;
  readonly projectFile: Pick<SupatermProjectFile, "scripts"> | null;
  readonly policy: Pick<ManagedPolicySummary, "lockedSettings"> | undefined;
}): ProjectActions {
  const saved = savedProjectScripts(input.settings, input.project);
  const scripts = isManagedSettingPath(input.policy, "defaultProjectScripts")
    ? []
    : (input.projectFile?.scripts ?? []);
  // Its name identifies a declared action, so a repeated one is dropped.
  const declared = scripts.filter(
    (script, index) => !scripts.slice(0, index).some((other) => sameName(other.name, script.name)),
  );
  if (declared.length === 0) return { saved, file: [], scripts: saved };

  const disabled =
    input.settings.projectSettingsOverrides[input.project.id]?.disabledFileScripts ?? [];
  // A shortcut follows an id, so it may depend on which names collide but never on their order.
  const plainIds = [
    UNNAMED_SCRIPT_ID,
    ...saved.map((script) => script.id),
    ...declared.map((script) => normalizeScriptId(script.name)),
  ];
  // A project has one setup and one done action; the first to claim a role keeps it.
  let setupClaimed = setupProjectScript(saved) !== null;
  let doneClaimed = doneProjectScript(saved) !== null;
  const file = declared.map((fileScript): ProjectFileAction => {
    const replacement = saved.find((script) => replacesFileScript(script, fileScript));
    if (replacement !== undefined) {
      return {
        script: fromFile(replacement.id, fileScript),
        status: "replaced",
        savedId: replacement.id,
      };
    }
    const plainId = normalizeScriptId(fileScript.name);
    const script = fromFile(
      plainIds.filter((id) => id === plainId).length === 1
        ? plainId
        : distinctFileScriptId(fileScript.name),
      fileScript,
    );
    if (disabled.some((name) => sameName(name, fileScript.name))) return { script, status: "off" };
    const runOnWorktreeCreate = script.runOnWorktreeCreate && !setupClaimed;
    const runOnDone = script.runOnDone === true && !doneClaimed;
    setupClaimed ||= runOnWorktreeCreate;
    doneClaimed ||= runOnDone;
    return { script: { ...script, runOnWorktreeCreate, runOnDone }, status: "on" };
  });
  return {
    saved,
    file,
    scripts: [
      ...saved,
      ...file.flatMap((action) => (action.status === "on" ? [action.script] : [])),
    ],
  };
}

interface ProjectScriptRuntimeEnvInput {
  project: {
    cwd: string;
  };
  worktreePath?: string | null;
  extraEnv?: Record<string, string>;
}

export function projectScriptCwd(input: {
  project: {
    cwd: string;
  };
  worktreePath?: string | null;
}): string {
  return input.worktreePath ?? input.project.cwd;
}

export function projectScriptRuntimeEnv(
  input: ProjectScriptRuntimeEnvInput,
): Record<string, string> {
  const env: Record<string, string> = {
    SUPATERM_PROJECT_ROOT: input.project.cwd,
  };
  if (input.worktreePath) {
    env.SUPATERM_WORKTREE_PATH = input.worktreePath;
  }
  if (input.extraEnv) {
    return { ...env, ...input.extraEnv };
  }
  return env;
}

export function setupProjectScript(scripts: readonly ProjectScript[]): ProjectScript | null {
  return scripts.find((script) => script.runOnWorktreeCreate) ?? null;
}

export function doneProjectScript(scripts: readonly ProjectScript[]): ProjectScript | null {
  return scripts.find((script) => script.runOnDone === true) ?? null;
}

export const automaticProjectScript = (
  scripts: readonly ProjectScript[],
  trigger: ProjectScriptTrigger,
) => (trigger === "done" ? doneProjectScript(scripts) : setupProjectScript(scripts));

const AUTOMATIC_SCRIPT_TERMINAL_ID = /^(?:setup|done)-/;

export const automaticScriptTerminalId = (
  trigger: ProjectScriptTrigger,
  scriptId: string,
  run?: string,
) => [trigger, scriptId, ...(run === undefined ? [] : [run])].join("-");

/** Such a terminal ends with its script. Once it did, the output of a failed one stays to be read. */
export const isAutomaticScriptTerminalId = (terminalId: string) =>
  AUTOMATIC_SCRIPT_TERMINAL_ID.test(terminalId);

export function projectScriptTerminalInput(command: string): string {
  return ` ${command.replace(/\r?\n/g, "\r")}\r`;
}
