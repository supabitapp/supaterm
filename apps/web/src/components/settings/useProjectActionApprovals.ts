import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import { revisionedQuery } from "@supaterm/client-runtime/state/revisionedQuery";
import { AuthTerminalOperateScope } from "@supaterm/contracts/auth";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ProjectScript } from "@supaterm/contracts/project";
import type { ProjectFileAction } from "@supaterm/shared/projectScripts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { projectScriptTriggers } from "../../projectScripts";
import { ensureProjectScriptsApproved } from "../../projectScriptsApproval";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentsWithScope } from "../../state/session";

interface ActionCheckout {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly projectId: ProjectId;
  readonly file: readonly ProjectFileAction[];
}

export type ActionApproval = "approved" | "needed" | "checking" | "unknown";

/** A person waits for this question, so a slow connection gets longer than starting a thread. */
const REVIEW_TIMEOUT_MS = 30_000;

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
  const approvable = useEnvironmentsWithScope(checkouts, AuthTerminalOperateScope);
  const asked = checkouts.filter(({ file }) => file.length > 0);
  // An action turned off drops out of the answer, so turning it on again must read a new one.
  const atom = approvalsAtom(
    JSON.stringify(
      asked.map(({ environmentId, projectId, file }) => [
        environmentId,
        projectId,
        JSON.stringify(file),
      ]),
    ),
  );
  const results = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const runs = asked.flatMap((checkout, index) => {
    const result = results[index]!;
    const answers = AsyncResult.isSuccess(result) ? result.value.projectScripts : undefined;
    return checkout.file.flatMap(({ status, script }) =>
      (status === "on" ? projectScriptTriggers(script) : []).map((kind) => {
        const answer = answers?.find(
          (entry) => entry.kind === kind && entry.command === script.command,
        );
        const approval: ActionApproval = answer
          ? answer.approved
            ? "approved"
            : "needed"
          : AsyncResult.isInitial(result) || result.waiting
            ? "checking"
            : "unknown";
        return { checkout, name: script.name.toLowerCase(), approval };
      }),
    );
  });
  const needed = runs.filter((run) => run.approval === "needed");

  return {
    /** One action can wait twice, once for each trigger, and in more than one checkout. */
    pendingCount: new Set(needed.map((run) => run.name)).size,
    loading: runs.length > 0 && results.every(AsyncResult.isInitial),
    failed: runs.some((run) => run.approval === "unknown"),
    canApprove: needed.some(({ checkout }) => approvable.has(checkout.environmentId)),
    /** The environments where something waits that this connection may not approve. */
    blockedOn: [
      ...new Set(
        needed.flatMap(({ checkout }) =>
          approvable.has(checkout.environmentId) ? [] : [checkout.label],
        ),
      ),
    ].join(", "),
    refresh,
    approvalOf(script: ProjectScript): ActionApproval {
      const name = script.name.toLowerCase();
      return (
        (["needed", "unknown", "checking"] as const).find((approval) =>
          runs.some((run) => run.name === name && run.approval === approval),
        ) ?? "approved"
      );
    },
    async review() {
      for (const { environmentId, projectId } of new Set(needed.map((run) => run.checkout))) {
        await ensureProjectScriptsApproved(
          scopeProjectRef(environmentId, projectId),
          undefined,
          REVIEW_TIMEOUT_MS,
        );
      }
      refresh();
    },
  };
}
