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

import { appAtomRegistry } from "./rpc/atomRegistry";
import { readProject } from "./state/entities";
import { filesystemEnvironment } from "./state/filesystem";
import { serverEnvironment } from "./state/server";
import { readEnvironmentScope } from "./state/session";
import { requestWorktreeLayoutApproval } from "./worktreeLayoutApproval";

type ProjectScriptsApprovalOutcome = "settled" | "dismissed";

async function askAboutProjectScripts(
  project: ScopedProjectRef,
): Promise<ProjectScriptsApprovalOutcome> {
  const { environmentId, projectId } = project;
  const can = (scope: Parameters<typeof readEnvironmentScope>[1]) =>
    readEnvironmentScope(environmentId, scope);
  if (!can(AuthFilesystemReadScope) || !can(AuthTerminalOperateScope)) return "settled";
  const read = await runAtomCommand(
    appAtomRegistry,
    filesystemEnvironment.readLayoutCommands,
    { environmentId, input: { projectId } },
    { reportFailure: false, reportDefect: false },
  );
  if (read._tag !== "Success") return "dismissed";
  const scripts = (read.value.projectScripts ?? []).filter((script) => !script.approved);
  if (scripts.length === 0) return "settled";

  const settings = appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));
  const answer = await requestWorktreeLayoutApproval({
    projectTitle: readProject(project)?.title ?? "",
    commands: scripts,
    canTurnOff:
      settings !== null && can(AuthSettingsWriteScope) && can(AuthOrchestrationOperateScope),
  });
  if (answer === "dismiss" || (answer === "turn-off" && settings === null)) return "dismissed";
  const saved =
    answer === "approve"
      ? await runAtomCommand(appAtomRegistry, filesystemEnvironment.approveLayoutCommands, {
          environmentId,
          input: { projectId, approvals: scripts.map(({ kind, command }) => ({ kind, command })) },
        })
      : await runAtomCommand(appAtomRegistry, serverEnvironment.updateSettings, {
          environmentId,
          input: {
            patch: {
              projectSettingsOverrides: {
                [projectId]: {
                  ...projectSettingsOverridesForWrite(settings!, projectId),
                  disabledFileScripts: [
                    ...(settings!.projectSettingsOverrides[projectId]?.disabledFileScripts ?? []),
                    ...scripts.map((script) => script.name),
                  ],
                },
              },
            },
          },
        });
  return saved._tag === "Success" ? "settled" : "dismissed";
}

const SETTLED_FOR_MS = 5 * 60_000;
const settledAt = new Map<string, number>();
const asking = new Map<string, Promise<ProjectScriptsApprovalOutcome>>();

/**
 * Asks once about the setup and done scripts a project's `supaterm.json` runs by itself. Nothing
 * waits on the answer to be yes: without one the host skips them. Marking a batch of threads done
 * asks once for all of them, and `recent` spares a settled project the read for a while.
 */
export function ensureProjectScriptsApproved(
  project: ScopedProjectRef,
  options: { readonly recent?: boolean } = {},
): Promise<ProjectScriptsApprovalOutcome> {
  const key = scopedProjectKey(project);
  if (options.recent && Date.now() - (settledAt.get(key) ?? -Infinity) < SETTLED_FOR_MS) {
    return Promise.resolve("settled");
  }
  const pending = asking.get(key);
  if (pending !== undefined) return pending;
  const outcome = askAboutProjectScripts(project)
    .then((result) => {
      if (result === "settled") settledAt.set(key, Date.now());
      return result;
    })
    .finally(() => asking.delete(key));
  asking.set(key, outcome);
  return outcome;
}
