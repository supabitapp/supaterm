import {
  AuthFilesystemReadScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
} from "@supaterm/contracts/auth";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ManagedPolicySummary } from "@supaterm/contracts/managedPolicy";
import type {
  ProjectScriptApproval,
  WorktreeLayoutCommand,
} from "@supaterm/contracts/workspaceFolders";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const environmentId = EnvironmentId.make("environment:layout");
const projectId = ProjectId.make("project:layout");

const state = vi.hoisted(() => ({
  scopes: new Set<string>(),
  commands: [] as WorktreeLayoutCommand[] | null,
  projectScripts: [] as ProjectScriptApproval[],
  policy: undefined as ManagedPolicySummary | undefined,
  approveFails: false,
  approved: [] as unknown[],
  reads: 0,
}));

vi.mock(import("@supaterm/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: (async (_registry: unknown, command: string, value: { input: unknown }) => {
    if (command === "read") {
      state.reads++;
      return state.commands === null
        ? { _tag: "Failure", cause: new Error("unavailable") }
        : {
            _tag: "Success",
            value: { commands: state.commands, projectScripts: state.projectScripts },
          };
    }
    state.approved.push(value.input);
    return state.approveFails
      ? { _tag: "Failure", cause: new Error("refused") }
      : { _tag: "Success", value: { commands: [] } };
  }) as never,
  squashAtomCommandFailure: ((result: { cause: unknown }) => result.cause) as never,
}));
vi.mock(
  import("./state/filesystem"),
  () =>
    ({
      filesystemEnvironment: { readLayoutCommands: "read", approveLayoutCommands: "approve" },
    }) as never,
);
vi.mock(
  import("./state/session"),
  () =>
    ({
      readEnvironmentScope: (_: EnvironmentId, scope: AuthEnvironmentScope) =>
        state.scopes.has(scope),
    }) as never,
);
vi.mock(
  import("./state/presentation"),
  () =>
    ({
      environmentPresentations: { serverConfigsAtom: "server-configs" },
    }) as never,
);
vi.mock(
  import("./rpc/atomRegistry"),
  () =>
    ({
      appAtomRegistry: {
        get: () =>
          new Map([
            [environmentId, { managedPolicy: state.policy, environment: { label: "laptop" } }],
          ]),
      },
    }) as never,
);

import {
  ensureWorktreeLayoutApproved,
  readWorktreeLayoutApprovalState,
  respondToWorktreeLayoutApproval,
  subscribeWorktreeLayoutApprovalHost,
} from "./worktreeLayoutApproval";

const create: WorktreeLayoutCommand = {
  kind: "create",
  command: "./scripts/new-workspace.sh",
  approved: false,
};
const remove: WorktreeLayoutCommand = {
  kind: "remove",
  command: "./scripts/remove-workspace.sh",
  approved: false,
};
const ensure = () =>
  ensureWorktreeLayoutApproved({ environmentId, projectId, projectTitle: "Shop" });
const untilAsked = () =>
  vi.waitFor(() => expect(readWorktreeLayoutApprovalState().open).toBe(true));
const respond = (approved: boolean) =>
  respondToWorktreeLayoutApproval(
    readWorktreeLayoutApprovalState().request!.id,
    approved ? "approve" : "dismiss",
  );

describe("worktree layout approval before a worktree thread starts", () => {
  beforeEach(() => {
    state.scopes = new Set([AuthFilesystemReadScope, AuthTerminalOperateScope]);
    state.commands = [create, remove];
    state.projectScripts = [];
    state.policy = undefined;
    state.approveFails = false;
    state.approved = [];
    state.reads = 0;
  });

  it("shows both unapproved commands and records the texts shown once the user approves", async () => {
    const unmount = subscribeWorktreeLayoutApprovalHost(() => {});
    const outcome = ensure();
    await untilAsked();
    expect(readWorktreeLayoutApprovalState().request).toMatchObject({
      projectTitle: "Shop",
      commands: [create, remove],
    });
    expect(state.approved).toEqual([]);

    respond(true);
    await expect(outcome).resolves.toEqual({ status: "proceed" });
    expect(state.approved).toEqual([
      {
        projectId,
        approvals: [
          { kind: "create", command: create.command },
          { kind: "remove", command: remove.command },
        ],
      },
    ]);
    unmount();
  });

  it("asks about everything the file runs when one command's text is not approved", async () => {
    const setup = { kind: "setup", name: "Setup", command: "pnpm i", approved: false } as const;
    state.commands = [{ ...create, approved: true }, remove];
    state.projectScripts = [setup];
    const unmount = subscribeWorktreeLayoutApprovalHost(() => {});
    const outcome = ensure();
    await untilAsked();
    expect(readWorktreeLayoutApprovalState().request?.commands).toEqual([
      { ...create, approved: true },
      remove,
      setup,
    ]);
    respond(true);
    await outcome;
    expect(state.approved).toEqual([
      {
        projectId,
        approvals: [
          { kind: "create", command: create.command },
          { kind: "remove", command: remove.command },
          { kind: "setup", command: setup.command },
        ],
      },
    ]);
    unmount();
  });

  it("records nothing and stops the send when the user cancels", async () => {
    const unmount = subscribeWorktreeLayoutApprovalHost(() => {});
    const outcome = ensure();
    await untilAsked();
    respond(false);
    await expect(outcome).resolves.toEqual({ status: "cancelled" });
    expect(state.approved).toEqual([]);
    unmount();
  });

  it("drops an answer to a request that another one replaced", async () => {
    const unmount = subscribeWorktreeLayoutApprovalHost(() => {});
    const first = ensure();
    await untilAsked();
    const shown = readWorktreeLayoutApprovalState().request!;
    state.commands = [{ ...create, command: "./scripts/other.sh" }];
    const second = ensure();
    await expect(first).resolves.toEqual({ status: "cancelled" });
    await vi.waitFor(() => expect(readWorktreeLayoutApprovalState().request).not.toBe(shown));

    respondToWorktreeLayoutApproval(shown.id, "approve");
    expect(readWorktreeLayoutApprovalState().open).toBe(true);
    expect(state.approved).toEqual([]);

    respond(false);
    await expect(second).resolves.toEqual({ status: "cancelled" });
    expect(state.approved).toEqual([]);
    unmount();
  });

  it("asks about another project after the open question, not instead of it", async () => {
    const unmount = subscribeWorktreeLayoutApprovalHost(() => {});
    const first = ensure();
    await untilAsked();
    const shown = readWorktreeLayoutApprovalState().request!;
    const otherProjectId = ProjectId.make("project:other");
    const second = ensureWorktreeLayoutApproved({
      environmentId,
      projectId: otherProjectId,
      projectTitle: "Other",
    });
    await vi.waitFor(() => expect(state.reads).toBe(2));
    expect(readWorktreeLayoutApprovalState().request).toBe(shown);

    respond(true);
    await expect(first).resolves.toEqual({ status: "proceed" });
    await vi.waitFor(() =>
      expect(readWorktreeLayoutApprovalState()).toMatchObject({
        open: true,
        request: { projectTitle: "Other" },
      }),
    );
    respond(true);
    await expect(second).resolves.toEqual({ status: "proceed" });
    expect(state.approved).toMatchObject([{ projectId }, { projectId: otherProjectId }]);
    unmount();
  });

  it("does not ask when every command is approved, or the project declares none", async () => {
    state.commands = [{ ...create, approved: true }];
    await expect(ensure()).resolves.toEqual({ status: "proceed" });
    state.commands = [];
    await expect(ensure()).resolves.toEqual({ status: "proceed" });
    expect(readWorktreeLayoutApprovalState().open).toBe(false);
  });

  it("stops with a reason on a connection that cannot approve", async () => {
    state.scopes = new Set([AuthFilesystemReadScope]);
    const outcome = await ensure();
    expect(outcome.status).toBe("blocked");
    expect(state.approved).toEqual([]);
  });

  it("leaves the answer to the server when the commands cannot be read or policy turns them off", async () => {
    state.commands = null;
    await expect(ensure()).resolves.toEqual({ status: "proceed" });
    state.commands = [create];
    state.policy = {
      organization: "Example Corp",
      lockedSettings: [],
      limits: { worktreeLayoutCommands: false },
    };
    await expect(ensure()).resolves.toEqual({ status: "proceed" });
    state.scopes = new Set([AuthTerminalOperateScope]);
    state.policy = undefined;
    await expect(ensure()).resolves.toEqual({ status: "proceed" });
    expect(state.approved).toEqual([]);
  });
});
