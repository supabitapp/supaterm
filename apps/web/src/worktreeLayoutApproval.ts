import { managedCapabilityDenial } from "@supaterm/client-runtime/contract-labels";
import { runAtomCommand, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { AuthFilesystemReadScope, AuthTerminalOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type {
  ProjectScriptApproval,
  WorktreeLayoutCommand,
} from "@supaterm/contracts/workspaceFolders";
import { getMessages, msg } from "gt-react";

import { appAtomRegistry } from "./rpc/atomRegistry";
import { filesystemEnvironment } from "./state/filesystem";
import { environmentPresentations } from "./state/presentation";
import { readEnvironmentScope } from "./state/session";

export interface WorktreeLayoutApprovalRequest {
  readonly id: number;
  /** What it asks about. A request replaces an open one about the same thing and waits for others. */
  readonly key: string;
  readonly projectTitle: string;
  /** The name of the environment whose machine runs the commands. */
  readonly machine: string;
  readonly commands: ReadonlyArray<WorktreeLayoutCommand | ProjectScriptApproval>;
  /** Whether the commands can be turned off for the project instead, which ends the asking. */
  readonly canTurnOff: boolean;
}

export type WorktreeLayoutApprovalAnswer = "approve" | "turn-off" | "dismiss";

export interface WorktreeLayoutApprovalState {
  readonly request: WorktreeLayoutApprovalRequest | null;
  readonly open: boolean;
}

let state: WorktreeLayoutApprovalState = { request: null, open: false };
let resolvePending: ((answer: WorktreeLayoutApprovalAnswer) => void) | null = null;
let lastRequestId = 0;
const waiting: Array<() => void> = [];
const listeners = new Set<() => void>();

function publish(next: WorktreeLayoutApprovalState): void {
  state = next;
  for (const listener of listeners) listener();
}

export function readWorktreeLayoutApprovalState(): WorktreeLayoutApprovalState {
  return state;
}

export function subscribeWorktreeLayoutApprovalHost(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    if (!listeners.delete(listener) || listeners.size > 0) return;
    if (state.request !== null) respondToWorktreeLayoutApproval(state.request.id, "dismiss");
  };
}

export function respondToWorktreeLayoutApproval(
  requestId: number,
  answer: WorktreeLayoutApprovalAnswer,
): void {
  if (state.request?.id !== requestId) return;
  const resolve = resolvePending;
  resolvePending = null;
  if (state.open) publish({ ...state, open: false });
  resolve?.(answer);
  waiting.shift()?.();
}

export function requestWorktreeLayoutApproval(
  input: Omit<WorktreeLayoutApprovalRequest, "id">,
): Promise<WorktreeLayoutApprovalAnswer> {
  if (listeners.size === 0) return Promise.resolve("dismiss");
  if (resolvePending !== null && state.request?.key !== input.key) {
    return new Promise((resolve) => {
      waiting.push(() => resolve(requestWorktreeLayoutApproval(input)));
    });
  }
  resolvePending?.("dismiss");
  const request = { ...input, id: ++lastRequestId };
  return new Promise((resolve) => {
    resolvePending = resolve;
    publish({ request, open: true });
  });
}

export type WorktreeLayoutApprovalOutcome =
  | { readonly status: "proceed" }
  | { readonly status: "cancelled" }
  | { readonly status: "blocked"; readonly message: string };

export async function ensureWorktreeLayoutApproved(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
}): Promise<WorktreeLayoutApprovalOutcome> {
  const m = await getMessages();
  const { environmentId, projectId } = input;
  if (!readEnvironmentScope(environmentId, AuthFilesystemReadScope)) return { status: "proceed" };
  const read = await runAtomCommand(
    appAtomRegistry,
    filesystemEnvironment.readLayoutCommands,
    { environmentId, input: { projectId } },
    { reportFailure: false, reportDefect: false },
  );
  if (read._tag !== "Success") return { status: "proceed" };
  if (read.value.commands.every((command) => command.approved)) return { status: "proceed" };
  // One answer covers everything the file runs by itself, its setup and done scripts included.
  const commands = [...read.value.commands, ...(read.value.projectScripts ?? [])];
  const config = appAtomRegistry.get(environmentPresentations.serverConfigsAtom).get(environmentId);
  if (managedCapabilityDenial(config?.managedPolicy, "worktreeLayoutCommands", m) !== undefined)
    return { status: "proceed" };
  if (!readEnvironmentScope(environmentId, AuthTerminalOperateScope)) {
    return {
      status: "blocked",
      message: m(
        msg(
          "This project sets up worktrees with its own command, which nobody has approved as it is written now. This connection cannot approve it: approve it from a client that can use the terminal.",
        ),
      ),
    };
  }
  const answer = await requestWorktreeLayoutApproval({
    key: `layout:${environmentId}:${projectId}`,
    projectTitle: input.projectTitle,
    machine: config?.environment.label ?? "",
    commands,
    canTurnOff: false,
  });
  if (answer !== "approve") return { status: "cancelled" };
  const approved = await runAtomCommand(
    appAtomRegistry,
    filesystemEnvironment.approveLayoutCommands,
    {
      environmentId,
      input: {
        projectId,
        approvals: commands.map(({ kind, command }) => ({ kind, command })),
      },
    },
    { reportFailure: false },
  );
  if (approved._tag !== "Success") {
    const error = squashAtomCommandFailure(approved);
    return {
      status: "blocked",
      message:
        error instanceof Error
          ? error.message
          : m(msg("Could not approve the worktree layout command.")),
    };
  }
  return { status: "proceed" };
}
