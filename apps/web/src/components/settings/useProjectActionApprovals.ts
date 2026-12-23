import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import { revisionedQuery } from "@supaterm/client-runtime/state/revisionedQuery";
import {
  AuthFilesystemReadScope,
  AuthTerminalOperateScope,
  EnvironmentId,
  ProjectId,
  type ProjectScript,
} from "@supaterm/contracts";
import type { ProjectFileAction } from "@supaterm/shared/projectScripts";
import { AsyncResult, Atom } from "effect/reactivity";

import { ensureProjectScriptsApproved } from "../../projectScriptsApproval";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentsWithScope } from "../../state/session";

interface ActionCheckout {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly file: readonly ProjectFileAction[];
}

export type ActionApproval = "approved" | "needed" | "checking" | "unknown";

const approvalsAtom = Atom.family((key: string) => {
  const queries = (JSON.parse(key) as ReadonlyArray<readonly [string, string, string]>).map(
    ([environmentId, projectId, declared]) =>
      revisionedQuery(
        filesystemEnvironment.layoutCommands({
          environmentId: EnvironmentId.make(environmentId),
          input: { projectId: ProjectId.make(projectId) },
        }),
        declared,
      ),
  );
  return Atom.readable(
    (get) => queries.map((query) => get(query)),
    (refresh) => queries.forEach(refresh),
  );
});

/** Whether a person approved the actions that `supaterm.json` runs by itself in these checkouts. */
export function useProjectActionApprovals(checkouts: readonly ActionCheckout[]) {
  const readable = useEnvironmentsWithScope(checkouts, AuthFilesystemReadScope);
  const approvable = useEnvironmentsWithScope(checkouts, AuthTerminalOperateScope);
  const read = checkouts.filter(({ environmentId }) => readable.has(environmentId));
  // The declared text decides what is approved, so an edit to the file reads the approvals again.
  const atom = approvalsAtom(
    JSON.stringify(
      read.map(({ environmentId, projectId, file }) => [
        environmentId,
        projectId,
        JSON.stringify(file),
      ]),
    ),
  );
  const results = useAtomValue(atom).map((result) => ({
    scripts: AsyncResult.getOrElse(result, () => null),
    waiting: result.waiting,
    failed: result._tag === "Failure",
  }));
  const refresh = useAtomRefresh(atom);
  const pending = results.map(({ scripts }) =>
    (scripts?.projectScripts ?? []).filter((script) => !script.approved),
  );
  const waitingCheckouts = read.filter((_, index) => pending[index]!.length > 0);

  return {
    /** One action can wait twice, once for each trigger, and in more than one checkout. */
    pendingCount: new Set(pending.flat().map((script) => script.name)).size,
    loading: results.some(({ scripts, failed }) => scripts === null && !failed),
    failed: results.some(({ failed }) => failed),
    canApprove: waitingCheckouts.some(({ environmentId }) => approvable.has(environmentId)),
    refresh,
    approvalOf(script: ProjectScript): ActionApproval {
      if (pending.flat().some(({ name }) => name === script.name)) return "needed";
      if (!script.runOnWorktreeCreate && !script.runOnDone) return "approved";
      const unanswered = results.filter(
        ({ scripts }) =>
          scripts === null ||
          (scripts.projectScripts !== undefined &&
            !scripts.projectScripts.some(
              ({ name, command }) => name === script.name && command === script.command,
            )),
      );
      if (unanswered.some(({ failed }) => failed)) return "unknown";
      return unanswered.some(({ waiting }) => waiting) ? "checking" : "approved";
    },
    async review() {
      for (const { environmentId, projectId } of waitingCheckouts) {
        await ensureProjectScriptsApproved(scopeProjectRef(environmentId, projectId));
      }
      refresh();
    },
  };
}
