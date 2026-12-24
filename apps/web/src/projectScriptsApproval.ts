import { scopedProjectKey } from "@supaterm/client-runtime/environment";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
} from "@supaterm/contracts/auth";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import { projectSettingsOverridesForWrite } from "@supaterm/shared/projectSettings";
import { getMessages, msg } from "gt-react";

import { stackedThreadToast, toastManager } from "./components/ui/toast";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { readProject } from "./state/entities";
import { filesystemEnvironment } from "./state/filesystem";
import { serverEnvironment } from "./state/server";
import { readEnvironmentScope } from "./state/session";
import { requestWorktreeLayoutApproval } from "./worktreeLayoutApproval";

const READ_TIMEOUT_MS = 2_000;
const UNDO_TIMEOUT_MS = 8_000;

/** The toast that can still undo a project's last "Never run". */
const undoToasts = new Map<string, string>();

async function askAboutProjectScripts(
  project: ScopedProjectRef,
  readTimeoutMs: number,
): Promise<void> {
  const { environmentId, projectId } = project;
  const can = (scope: Parameters<typeof readEnvironmentScope>[1]) =>
    readEnvironmentScope(environmentId, scope);
  if (!can(AuthFilesystemReadScope) || !can(AuthTerminalOperateScope)) return;
  const read = await Promise.race([
    runAtomCommand(
      appAtomRegistry,
      filesystemEnvironment.readLayoutCommands,
      { environmentId, input: { projectId } },
      { reportFailure: false, reportDefect: false },
    ),
    // The host skips what nobody approved, so a stalled connection only costs the question.
    new Promise<null>((resolve) => setTimeout(resolve, readTimeoutMs, null)),
  ]);
  if (read?._tag !== "Success") return;
  // One answer covers them all, so a change to one shows the others beside it.
  const scripts = read.value.projectScripts ?? [];
  if (scripts.every((script) => script.approved)) return;

  const title = readProject(project)?.title ?? "";
  const answer = await requestWorktreeLayoutApproval({
    key: `scripts:${scopedProjectKey(project)}`,
    projectTitle: title,
    machine:
      appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))?.environment.label ??
      "",
    commands: scripts,
    canTurnOff: can(AuthSettingsWriteScope) && can(AuthOrchestrationOperateScope),
  });
  if (answer === "approve") {
    const approved = await runAtomCommand(
      appAtomRegistry,
      filesystemEnvironment.approveLayoutCommands,
      {
        environmentId,
        input: { projectId, approvals: scripts.map(({ kind, command }) => ({ kind, command })) },
      },
    );
    if (approved._tag === "Success") return;
    const m = await getMessages();
    toastManager.add({
      type: "error",
      title: m(msg`Couldn't approve the actions in ${{ project: title }}`),
    });
    return;
  }
  if (answer === "dismiss") return;
  const disabled = readDisabledScripts(project);
  // Undo takes back only what this answer turned off.
  const names = [...new Set(scripts.map((script) => script.name))].filter(
    (name) => !disabled.some((other) => other.toLowerCase() === name.toLowerCase()),
  );
  if (names.length === 0) return;
  const key = scopedProjectKey(project);
  const earlier = undoToasts.get(key);
  if (earlier !== undefined) {
    undoToasts.delete(key);
    toastManager.close(earlier);
  }
  if (!(await writeDisabledScripts(project, [...disabled, ...names]))) return;
  const m = await getMessages();
  const toastId = toastManager.add(
    stackedThreadToast({
      type: "success",
      title: m(msg`Turned off in ${{ project: title }}`),
      description: m(
        msg`${{ names: names.join(", ") }}. You can change this in Settings → Projects.`,
      ),
      timeout: UNDO_TIMEOUT_MS,
      actionProps: {
        children: m(msg("Undo")),
        onClick: () => {
          // A second click, or one after a newer answer, would undo what was saved since.
          if (undoToasts.get(key) !== toastId) return;
          undoToasts.delete(key);
          void writeDisabledScripts(
            project,
            readDisabledScripts(project).filter((name) => !names.includes(name)),
          ).then((saved) => {
            if (saved) toastManager.close(toastId);
            else if (!undoToasts.has(key)) undoToasts.set(key, toastId);
          });
        },
      },
      data: { hideCopyButton: true },
    }),
  );
  undoToasts.set(key, toastId);
}

const readSettings = ({ environmentId }: ScopedProjectRef) =>
  appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));

const readDisabledScripts = (project: ScopedProjectRef) =>
  readSettings(project)?.projectSettingsOverrides[project.projectId]?.disabledFileScripts ?? [];

async function writeDisabledScripts(
  project: ScopedProjectRef,
  disabledFileScripts: readonly string[],
): Promise<boolean> {
  const { environmentId, projectId } = project;
  const settings = readSettings(project);
  if (settings === null) return false;
  const saved = await runAtomCommand(appAtomRegistry, serverEnvironment.updateSettings, {
    environmentId,
    input: {
      patch: {
        projectSettingsOverrides: {
          [projectId]: {
            ...projectSettingsOverridesForWrite(settings, projectId),
            disabledFileScripts,
          },
        },
      },
    },
  });
  if (saved._tag === "Success") return true;
  const m = await getMessages();
  toastManager.add({ type: "error", title: m(msg("Failed to save project actions")) });
  return false;
}

const asking = new Map<string, Promise<void>>();

/**
 * Asks one question about all the scripts a project's `supaterm.json` runs by itself, when a person
 * has not approved their text. Callers go on whatever the answer: the host skips an unapproved
 * script. Marking a batch of threads done asks once for each project in it. `root` is the folder
 * the caller works in; a repository the project only tracks runs none of the project's scripts.
 */
export function ensureProjectScriptsApproved(
  project: ScopedProjectRef,
  root?: string | null,
  readTimeoutMs = READ_TIMEOUT_MS,
): Promise<void> {
  if (root !== undefined && readProject(project)?.workspaceRoot !== root) return Promise.resolve();
  // Callers that wait longer must not lend their deadline to the others. The dialog is still shared.
  const key = `${readTimeoutMs}:${scopedProjectKey(project)}`;
  const pending = asking.get(key);
  if (pending !== undefined) return pending;
  const asked = askAboutProjectScripts(project, readTimeoutMs).finally(() => asking.delete(key));
  asking.set(key, asked);
  return asked;
}
