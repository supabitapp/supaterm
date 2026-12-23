import { scopedProjectKey } from "@supaterm/client-runtime/environment";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  type ScopedProjectRef,
} from "@supaterm/contracts";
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

async function askAboutProjectScripts(project: ScopedProjectRef): Promise<void> {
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
    new Promise<null>((resolve) => setTimeout(resolve, READ_TIMEOUT_MS, null)),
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
    await runAtomCommand(appAtomRegistry, filesystemEnvironment.approveLayoutCommands, {
      environmentId,
      input: { projectId, approvals: scripts.map(({ kind, command }) => ({ kind, command })) },
    });
    return;
  }
  if (answer === "dismiss") return;
  const names = scripts.map((script) => script.name);
  const turnedOff = await updateDisabledScripts(project, (disabled) => [
    ...new Set([...disabled, ...names]),
  ]);
  if (!turnedOff) return;
  const m = await getMessages();
  const toastId = toastManager.add(
    stackedThreadToast({
      type: "success",
      title: m(msg`Turned off in ${{ project: title }}`),
      description: m(
        msg`${{ names: names.join(", ") }}. You can turn them back on in Settings → Projects.`,
      ),
      timeout: UNDO_TIMEOUT_MS,
      actionProps: {
        children: m(msg("Undo")),
        onClick: () => {
          toastManager.close(toastId);
          void updateDisabledScripts(project, (disabled) =>
            disabled.filter((name) => !names.includes(name)),
          );
        },
      },
      data: { hideCopyButton: true },
    }),
  );
}

/** Reads the project's settings as they are now: another client may have changed them meanwhile. */
async function updateDisabledScripts(
  { environmentId, projectId }: ScopedProjectRef,
  update: (disabled: readonly string[]) => readonly string[],
): Promise<boolean> {
  const settings = appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));
  if (settings === null) return false;
  const disabled = settings.projectSettingsOverrides[projectId]?.disabledFileScripts ?? [];
  const saved = await runAtomCommand(appAtomRegistry, serverEnvironment.updateSettings, {
    environmentId,
    input: {
      patch: {
        projectSettingsOverrides: {
          [projectId]: {
            ...projectSettingsOverridesForWrite(settings, projectId),
            disabledFileScripts: update(disabled),
          },
        },
      },
    },
  });
  return saved._tag === "Success";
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
): Promise<void> {
  if (root !== undefined && readProject(project)?.workspaceRoot !== root) return Promise.resolve();
  const key = scopedProjectKey(project);
  const pending = asking.get(key);
  if (pending !== undefined) return pending;
  const asked = askAboutProjectScripts(project).finally(() => asking.delete(key));
  asking.set(key, asked);
  return asked;
}
