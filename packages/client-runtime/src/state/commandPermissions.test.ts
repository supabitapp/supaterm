import { requestGuarded, runStreamGuarded } from "../rpc/client.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { RpcSession } from "../rpc/session.ts";
import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthPreviewOperateScope,
  AuthTerminalOperateScope,
  ThreadId,
  EnvironmentId,
  ScheduledTaskId,
  WS_METHODS,
  ORCHESTRATION_V2_WS_METHODS,
  type AuthSessionState,
} from "@supaterm/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { createCommandPermissions } from "./commandPermissions.ts";

vi.mock("./session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: sessions }),
}));
const sessions = Atom.family((_id: EnvironmentId) =>
  Atom.make<AsyncResult.AsyncResult<AuthSessionState, string>>(AsyncResult.initial()),
);
const env = EnvironmentId.make("target");
const other = EnvironmentId.make("other");
const grant = (allowed: boolean): AuthSessionState => ({
  authenticated: true,
  auth: {
    policy: "remote-reachable",
    bootstrapMethods: [],
    sessionMethods: [],
    sessionCookieName: "test",
  },
  scopes: allowed ? [AuthOrchestrationOperateScope] : [],
});
const runtime = Atom.runtime(
  Layer.succeed(EnvironmentRegistry, {
    run: (_id: EnvironmentId, effect: Effect.Effect<unknown>) => effect,
  } as unknown as EnvironmentRegistry["Service"]),
);
const permissions = createCommandPermissions(runtime, WS_METHODS.scheduledTasksDelete);
const setup = Effect.gen(function* () {
  const registry = AtomRegistry.make();
  registry.mount(sessions(env));
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  return registry;
});

describe("command permissions", () => {
  it.effect("requires the destination access grant to prepare a relay link", () =>
    Effect.gen(function* () {
      const registry = yield* setup;
      const relay = createCommandPermissions(runtime, WS_METHODS.prepareRelay);
      registry.set(sessions(env), AsyncResult.success(grant(true)));
      expect(registry.get(relay.permissionAtom(env))).toBe(false);
      expect((yield* relay.authorize(registry, env).pipe(Effect.flip))._tag).toBe(
        "EnvironmentAuthorizationError",
      );
      registry.set(
        sessions(env),
        AsyncResult.success({
          ...grant(false),
          scopes: [AuthAccessWriteScope],
        }),
      );
      expect(registry.get(relay.permissionAtom(env))).toBe(true);
      yield* relay.authorize(registry, env);
      registry.set(sessions(other), AsyncResult.success(grant(false)));
      expect(registry.get(relay.permissionAtom(other))).toBe(false);
    }),
  );
  it.effect.each([
    { method: WS_METHODS.mcpAppsCallTool, scope: AuthOrchestrationOperateScope },
    { method: WS_METHODS.mcpAppsUpdateModelContext, scope: AuthOrchestrationOperateScope },
    { method: WS_METHODS.previewReportProfiles, scope: AuthPreviewOperateScope },
    { method: ORCHESTRATION_V2_WS_METHODS.stopWorkflow, scope: AuthOrchestrationOperateScope },
    { method: WS_METHODS.pullRequestsGenerateReviewGuide, scope: AuthOrchestrationOperateScope },
    { method: WS_METHODS.threadHandoffStart, scope: AuthOrchestrationOperateScope },
    { method: WS_METHODS.threadHandoffCancel, scope: AuthOrchestrationOperateScope },
    { method: WS_METHODS.threadHandoffAdopt, scope: AuthOrchestrationOperateScope },
    { method: WS_METHODS.projectsCreateFromThread, scope: AuthOrchestrationOperateScope },
    { method: WS_METHODS.threadsMoveWorkspace, scope: AuthOrchestrationOperateScope },
    { method: WS_METHODS.peerLinksPairClient, scope: AuthAccessWriteScope },
    { method: WS_METHODS.peerLinksPairLink, scope: AuthAccessWriteScope },
  ])("checks the destination grant for $method", ({ method, scope }) =>
    Effect.gen(function* () {
      const registry = yield* setup;
      const operation = createCommandPermissions(runtime, method);
      registry.set(sessions(env), AsyncResult.success(grant(false)));
      expect(registry.get(operation.permissionAtom(env))).toBe(false);
      expect((yield* operation.authorize(registry, env).pipe(Effect.flip)).requiredScope).toBe(
        scope,
      );
      registry.set(sessions(env), AsyncResult.success({ ...grant(false), scopes: [scope] }));
      expect(registry.get(operation.permissionAtom(env))).toBe(true);
      yield* operation.authorize(registry, env);
    }),
  );
  it.effect("requires the destination grant to control question timers", () =>
    Effect.gen(function* () {
      const registry = yield* setup;
      const timer = { type: "thread.user-input.auto-dismiss.pause" };
      const timerPermissions = createCommandPermissions(
        runtime,
        ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
      );
      registry.set(sessions(env), AsyncResult.success(grant(false)));
      expect(registry.get(timerPermissions.permissionAtom(env, timer))).toBe(false);
      const denied = yield* timerPermissions.authorize(registry, env, timer).pipe(Effect.flip);
      expect(denied._tag).toBe("EnvironmentAuthorizationError");
      registry.set(sessions(env), AsyncResult.success(grant(true)));
      expect(registry.get(timerPermissions.permissionAtom(env, timer))).toBe(true);
      yield* timerPermissions.authorize(registry, env, timer);
    }),
  );
  it.effect("checks read access for provider refresh and push", () =>
    Effect.gen(function* () {
      const registry = yield* setup;
      const refresh = createCommandPermissions(runtime, WS_METHODS.serverRefreshProviders);
      const push = createCommandPermissions(runtime, WS_METHODS.serverMobilePush);
      registry.set(sessions(env), AsyncResult.success(grant(true)));
      expect(registry.get(refresh.permissionAtom(env))).toBe(false);
      expect((yield* refresh.authorize(registry, env).pipe(Effect.flip))._tag).toBe(
        "EnvironmentAuthorizationError",
      );
      registry.set(
        sessions(env),
        AsyncResult.success({
          ...grant(false),
          scopes: [AuthOrchestrationReadScope],
          permissions: [AuthOrchestrationReadScope],
        }),
      );
      expect(registry.get(refresh.permissionAtom(env))).toBe(true);
      expect(registry.get(push.permissionAtom(env))).toBe(true);
      yield* push.authorize(registry, env);
      yield* refresh.authorize(registry, env);
      registry.set(sessions(other), AsyncResult.success(grant(false)));
      expect(registry.get(refresh.permissionAtom(other))).toBe(false);
      expect(registry.get(push.permissionAtom(other))).toBe(false);
      expect((yield* push.authorize(registry, other).pipe(Effect.flip))._tag).toBe(
        "EnvironmentAuthorizationError",
      );
      expect((yield* refresh.authorize(registry, other).pipe(Effect.flip))._tag).toBe(
        "EnvironmentAuthorizationError",
      );
      registry.set(sessions(env), AsyncResult.success(grant(false)));
      expect(registry.get(refresh.permissionAtom(env))).toBe(false);
      expect((yield* refresh.authorize(registry, env).pipe(Effect.flip))._tag).toBe(
        "EnvironmentAuthorizationError",
      );
    }),
  );

  it.effect("requires the destination terminal grant to stop a discovered server", () =>
    Effect.gen(function* () {
      const registry = yield* setup;
      const stop = createCommandPermissions(runtime, WS_METHODS.previewStopLocalServer);
      registry.set(
        sessions(env),
        AsyncResult.success({
          ...grant(true),
          scopes: [AuthOrchestrationOperateScope, AuthPreviewOperateScope],
        }),
      );
      expect(registry.get(stop.permissionAtom(env))).toBe(false);
      expect((yield* stop.authorize(registry, env).pipe(Effect.flip))._tag).toBe(
        "EnvironmentAuthorizationError",
      );
      registry.set(
        sessions(env),
        AsyncResult.success({ ...grant(false), scopes: [AuthTerminalOperateScope] }),
      );
      expect(registry.get(stop.permissionAtom(env))).toBe(true);
      yield* stop.authorize(registry, env);
    }),
  );

  it.effect.each([
    { method: WS_METHODS.serverReclaimDatabaseSpace, scope: AuthEnvironmentMaintainScope },
    { method: WS_METHODS.workspaceApproveLayoutCommands, scope: AuthTerminalOperateScope },
    { method: WS_METHODS.providerMcpSignInStart, scope: AuthProvidersManageScope },
    { method: WS_METHODS.providerConsumeResetCredit, scope: AuthProvidersManageScope },
    { method: WS_METHODS.serverListSecretProviderConfigChoices, scope: AuthProvidersManageScope },
    { method: WS_METHODS.issuesCreate, scope: AuthSourceControlWriteScope },
    { method: WS_METHODS.issuesComment, scope: AuthSourceControlWriteScope },
    { method: WS_METHODS.issuesUpdate, scope: AuthSourceControlWriteScope },
    { method: WS_METHODS.issuesSetState, scope: AuthSourceControlWriteScope },
    { method: WS_METHODS.issuesReact, scope: AuthSourceControlWriteScope },
    { method: WS_METHODS.deviceSimlockIdentity, scope: AuthSettingsWriteScope },
    { method: WS_METHODS.issueTrackersConnect, scope: AuthSettingsWriteScope },
    { method: WS_METHODS.issueTrackersBindProject, scope: AuthSettingsWriteScope },
  ])("requires the destination $scope grant for $method", ({ method, scope }) =>
    Effect.gen(function* () {
      const registry = yield* setup;
      const command = createCommandPermissions(runtime, method);
      registry.set(sessions(env), AsyncResult.success(grant(true)));
      expect(registry.get(command.permissionAtom(env))).toBe(false);
      expect((yield* command.authorize(registry, env).pipe(Effect.flip))._tag).toBe(
        "EnvironmentAuthorizationError",
      );
      registry.set(sessions(env), AsyncResult.success({ ...grant(true), scopes: [scope] }));
      expect(registry.get(command.permissionAtom(env))).toBe(true);
      yield* command.authorize(registry, env);
      registry.set(sessions(other), AsyncResult.success(grant(false)));
      expect(registry.get(command.permissionAtom(other))).toBe(false);
    }),
  );

  it.effect.each([
    {
      method: WS_METHODS.serverCheckSecretSource,
      scopes: [AuthSettingsWriteScope, AuthProvidersManageScope],
      settingsWriteSuffices: false,
      input: undefined,
    },
    {
      method: WS_METHODS.deviceSimlockIdentity,
      scopes: [AuthSettingsWriteScope, AuthProvidersManageScope],
      settingsWriteSuffices: false,
      input: {
        gatewayUrl: "https://pool.test",
        agentToken: { provider: "work", reference: "op://Work/Simlock/token" },
      },
    },
    {
      method: WS_METHODS.issueTrackersConnect,
      scopes: [AuthSettingsWriteScope, AuthProvidersManageScope],
      settingsWriteSuffices: false,
      input: { tracker: "jira", token: { provider: "work", reference: "op://Work/Jira/token" } },
    },
  ])(
    "requires the destination grant for $method",
    ({ method, scopes, settingsWriteSuffices, input }) =>
      Effect.gen(function* () {
        const registry = yield* setup;
        const check = createCommandPermissions(runtime, method);
        registry.set(sessions(env), AsyncResult.success(grant(true)));
        expect(registry.get(check.permissionAtom(env, input))).toBe(false);
        registry.set(
          sessions(env),
          AsyncResult.success({
            ...grant(false),
            scopes: [AuthSettingsWriteScope],
            permissions: [AuthSettingsWriteScope],
          }),
        );
        expect(registry.get(check.permissionAtom(env, input))).toBe(settingsWriteSuffices);
        registry.set(
          sessions(env),
          AsyncResult.success({ ...grant(false), scopes, permissions: scopes }),
        );
        expect(registry.get(check.permissionAtom(env, input))).toBe(true);
        yield* check.authorize(registry, env, input);
      }),
  );

  it.effect.each([WS_METHODS.scheduledTasksDelete])(
    "uses the target grant for both availability and execution of %s",
    (method) =>
      Effect.gen(function* () {
        const registry = yield* setup;
        const permissions = createCommandPermissions(runtime, method);
        registry.set(sessions(env), AsyncResult.success(grant(true)));
        expect(registry.get(permissions.permissionAtom(env))).toBe(true);
        expect(permissions.permissionAtom(env)).toBe(permissions.permissionAtom(env));
        yield* permissions.authorize(registry, env);
        registry.set(sessions(other), AsyncResult.success(grant(false)));
        expect(registry.get(permissions.permissionAtom(other))).toBe(false);
        const denied = yield* permissions.authorize(registry, other).pipe(Effect.flip);
        expect(denied._tag).toBe("EnvironmentAuthorizationError");
      }),
  );
  it.effect("waits for an initial grant", () =>
    Effect.gen(function* () {
      const registry = yield* setup;
      const fiber = yield* permissions.authorize(registry, env).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      registry.set(sessions(env), AsyncResult.success(grant(true)));
      yield* Fiber.join(fiber);
    }),
  );
  it.effect(
    "denies failed and unauthenticated sessions, but accepts a cached refreshing grant",
    () =>
      Effect.gen(function* () {
        const registry = yield* setup;
        registry.set(sessions(env), AsyncResult.failure(Cause.fail("offline")));
        expect((yield* permissions.authorize(registry, env).pipe(Effect.flip))._tag).toBe(
          "EnvironmentAuthorizationError",
        );
        registry.set(sessions(env), AsyncResult.success({ ...grant(true), authenticated: false }));
        expect((yield* permissions.authorize(registry, env).pipe(Effect.flip))._tag).toBe(
          "EnvironmentAuthorizationError",
        );
        registry.set(sessions(env), AsyncResult.waiting(AsyncResult.success(grant(true))));
        yield* permissions.authorize(registry, env);
      }),
  );
});

it.effect(
  "requires source control alone for git, and both grants when attaching a worktree to a thread",
  () =>
    Effect.gen(function* () {
      const registry = yield* setup;
      registry.set(sessions(env), AsyncResult.success(grant(true)));
      const git = createCommandPermissions(runtime, WS_METHODS.vcsInit);
      expect((yield* git.authorize(registry, env).pipe(Effect.flip)).requiredScope).toBe(
        AuthSourceControlWriteScope,
      );
      registry.set(
        sessions(env),
        AsyncResult.success({
          ...grant(false),
          scopes: [AuthSourceControlWriteScope],
        }),
      );
      yield* git.authorize(registry, env);
      const prepare = createCommandPermissions(runtime, WS_METHODS.gitPreparePullRequestThread);
      const input = {
        cwd: "/repo",
        reference: "123",
        mode: "worktree",
        threadId: ThreadId.make("thread"),
      };
      expect(registry.get(prepare.permissionAtom(env, input))).toBe(false);
      expect((yield* prepare.authorize(registry, env, input).pipe(Effect.flip)).requiredScope).toBe(
        AuthOrchestrationOperateScope,
      );
      yield* prepare.authorize(registry, env, { ...input, threadId: undefined });
      registry.set(
        sessions(env),
        AsyncResult.success({
          ...grant(true),
          scopes: [AuthSourceControlWriteScope, AuthOrchestrationOperateScope],
        }),
      );
      expect(registry.get(prepare.permissionAtom(env, input))).toBe(true);
      yield* prepare.authorize(registry, env, input);
    }),
);

it.effect.each(["commit", "push", "commit_push", "create_pr", "commit_push_pr"] as const)(
  "%s needs thread read permission only when generating a PR from a thread",
  (action) =>
    Effect.gen(function* () {
      const registry = yield* setup;
      const command = createCommandPermissions(runtime, WS_METHODS.gitRunStackedAction);
      const input = { actionId: "action", cwd: "/repo", action };
      const withThread = { ...input, threadId: ThreadId.make("thread") };
      const session = {
        ...grant(false),
        scopes: [AuthSourceControlWriteScope],
        permissions: [AuthSourceControlWriteScope],
      };
      registry.set(sessions(env), AsyncResult.success(session));
      expect(registry.get(command.permissionAtom(env, input))).toBe(true);
      yield* command.authorize(registry, env, input);
      const readsThread = action === "create_pr" || action === "commit_push_pr";
      expect(registry.get(command.permissionAtom(env, withThread))).toBe(!readsThread);
      if (readsThread) {
        expect(yield* command.authorize(registry, env, withThread).pipe(Effect.flip)).toMatchObject(
          { requiredScope: AuthOrchestrationReadScope },
        );
      } else {
        yield* command.authorize(registry, env, withThread);
      }
      registry.set(
        sessions(env),
        AsyncResult.success({
          ...session,
          scopes: [AuthSourceControlWriteScope, AuthOrchestrationReadScope],
          permissions: [AuthSourceControlWriteScope, AuthOrchestrationReadScope],
        }),
      );
      expect(registry.get(command.permissionAtom(env, withThread))).toBe(true);
      yield* command.authorize(registry, env, withThread);
    }),
);

it.effect("honors exact empty permissions", () =>
  Effect.gen(function* () {
    const registry = yield* setup;
    const git = createCommandPermissions(runtime, WS_METHODS.vcsInit);
    registry.set(sessions(env), AsyncResult.success({ ...grant(true), scopes: [] }));
    expect(registry.get(git.permissionAtom(env))).toBe(false);
    const denied = yield* git.authorize(registry, env).pipe(Effect.flip);
    expect(denied).toMatchObject({
      requiredScope: AuthSourceControlWriteScope,
    });
  }),
);

it.effect("rejects protected unary and streamed RPCs outside a guarded command", () =>
  Effect.gen(function* () {
    let writes = 0;
    const session = {
      client: {
        [WS_METHODS.scheduledTasksDelete]: () =>
          Effect.sync(() => {
            writes++;
            return { id: ScheduledTaskId.make("task") };
          }),
        [WS_METHODS.gitRunStackedAction]: () =>
          Stream.fromEffect(
            Effect.sync(() => {
              writes++;
            }),
          ),
      },
    } as unknown as RpcSession;
    const supervisor = {
      target: { environmentId: env, label: "target" },
      session: yield* SubscriptionRef.make(Option.some(session)),
    } as unknown as EnvironmentSupervisor["Service"];
    const unary = yield* requestGuarded(WS_METHODS.scheduledTasksDelete, {
      id: ScheduledTaskId.make("task"),
    }).pipe(Effect.provideService(EnvironmentSupervisor, supervisor), Effect.flip);
    expect(unary._tag).toBe("EnvironmentAuthorizationError");
    const streamed = yield* runStreamGuarded(WS_METHODS.gitRunStackedAction, {
      actionId: "test-action",
      cwd: "/repo",
      action: "commit",
    }).pipe(Stream.runDrain, Effect.provideService(EnvironmentSupervisor, supervisor), Effect.flip);
    expect(streamed._tag).toBe("EnvironmentAuthorizationError");
    expect(writes).toBe(0);
  }),
);
