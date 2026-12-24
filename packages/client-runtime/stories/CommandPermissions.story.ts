import {
  AuthPreviewOperateScope,
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
} from "@supaterm/contracts/auth";
import { EnvironmentId, ScheduledTaskId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@supaterm/contracts/orchestrationV2";
import type { PeerLinkSummary } from "@supaterm/contracts/peerLink";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as EnvironmentSupervisor from "../src/connection/supervisor.ts";

import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
} from "../src/connection/catalog.ts";
import { BearerConnectionTarget } from "../src/connection/model.ts";
import * as EnvironmentSessions from "../src/state/environmentSessions.ts";
import * as Story from "../testkit/story/Story.ts";

const { Commands } = Story;

const PEER_SUMMARY: PeerLinkSummary = {
  environmentId: EnvironmentId.make("peer"),
  label: "Box",
  urls: ["https://box.example.test"],
  access: "auto",
  linkedAt: DateTime.makeUnsafe("2026-10-01T12:00:00Z"),
  expiresAt: DateTime.makeUnsafe("2026-10-31T12:00:00Z"),
  lastReachedAt: null,
  lastError: null,
  status: "reachable",
};

describe("Spec: Command Permissions and Scope Enforcement", () => {
  it.effect(
    "enforces per-environment isolation, memoization, and static single- and multi-scope grants",
    () => {
      const target = Commands.host("target", { label: "Target Host" });
      const other = Commands.host("other", { label: "Other Host" });
      const staticCases = [
        { method: WS_METHODS.prepareRelay, scope: AuthAccessWriteScope },
        { method: WS_METHODS.serverMobilePush, scope: AuthOrchestrationReadScope },
        { method: WS_METHODS.previewStopLocalServer, scope: AuthTerminalOperateScope },
        { method: WS_METHODS.mcpAppsCallTool, scope: AuthOrchestrationOperateScope },
        { method: WS_METHODS.mcpAppsUpdateModelContext, scope: AuthOrchestrationOperateScope },
        { method: WS_METHODS.previewReportProfiles, scope: AuthPreviewOperateScope },
        { method: ORCHESTRATION_V2_WS_METHODS.stopWorkflow, scope: AuthOrchestrationOperateScope },
        {
          method: WS_METHODS.pullRequestsGenerateReviewGuide,
          scope: AuthOrchestrationOperateScope,
        },
        { method: WS_METHODS.threadHandoffStart, scope: AuthOrchestrationOperateScope },
        { method: WS_METHODS.threadHandoffCancel, scope: AuthOrchestrationOperateScope },
        { method: WS_METHODS.threadHandoffAdopt, scope: AuthOrchestrationOperateScope },
        { method: WS_METHODS.projectsCreateFromThread, scope: AuthOrchestrationOperateScope },
        { method: WS_METHODS.threadsMoveWorkspace, scope: AuthOrchestrationOperateScope },
        { method: WS_METHODS.peerLinksPairClient, scope: AuthAccessWriteScope },
        { method: WS_METHODS.peerLinksPairLink, scope: AuthAccessWriteScope },
        { method: WS_METHODS.workspaceApproveLayoutCommands, scope: AuthTerminalOperateScope },
        { method: WS_METHODS.providerConsumeResetCredit, scope: AuthProvidersManageScope },
        {
          method: WS_METHODS.serverListSecretProviderConfigChoices,
          scope: AuthProvidersManageScope,
        },
        { method: WS_METHODS.issuesCreate, scope: AuthSourceControlWriteScope },
        { method: WS_METHODS.issuesComment, scope: AuthSourceControlWriteScope },
        { method: WS_METHODS.issuesUpdate, scope: AuthSourceControlWriteScope },
        { method: WS_METHODS.issuesSetState, scope: AuthSourceControlWriteScope },
        { method: WS_METHODS.issuesReact, scope: AuthSourceControlWriteScope },
        { method: WS_METHODS.deviceSimlockIdentity, scope: AuthSettingsWriteScope },
        { method: WS_METHODS.issueTrackersConnect, scope: AuthSettingsWriteScope },
        { method: WS_METHODS.issueTrackersBindProject, scope: AuthSettingsWriteScope },
        { method: WS_METHODS.serverRefreshProviders, scope: AuthOrchestrationReadScope },
        { method: WS_METHODS.serverReclaimDatabaseSpace, scope: AuthEnvironmentMaintainScope },
        { method: WS_METHODS.providerMcpSignInStart, scope: AuthProvidersManageScope },
        { method: WS_METHODS.peerLinksAnswerRequest, scope: AuthAccessWriteScope },
      ] as const;
      const secretScopes = [AuthSettingsWriteScope, AuthProvidersManageScope] as const;

      return Story.make({
        name: "permissions-static-and-multi-scope",
        hosts: [target, other],
      })(
        Commands.connect(target),
        Commands.connect(other),
        Commands.grant(target, [AuthOrchestrationOperateScope]),
        Commands.grant(other, []),

        Commands.expectAllowed(target, WS_METHODS.scheduledTasksDelete, { memoized: true }),
        Commands.expectDenied(other, WS_METHODS.scheduledTasksDelete),

        Commands.expectDenied(other, ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
          input: { type: "thread.user-input.auto-dismiss.pause" },
          requiredScope: AuthOrchestrationOperateScope,
        }),
        Commands.expectAllowed(target, ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
          input: { type: "thread.user-input.auto-dismiss.pause" },
        }),
        Commands.expectDenied(target, WS_METHODS.prepareRelay),
        Commands.expectDenied(target, WS_METHODS.serverRefreshProviders),
        Commands.grant(target, [AuthOrchestrationOperateScope, AuthPreviewOperateScope]),
        Commands.expectDenied(target, WS_METHODS.previewStopLocalServer),
        ...staticCases.flatMap(({ method, scope }) => [
          Commands.grant(target, []),
          Commands.expectDenied(target, method, { requiredScope: scope }),
          Commands.grant(target, [scope]),
          Commands.expectAllowed(target, method),
          Commands.expectDenied(other, method),
          Commands.grant(target, []),
          Commands.expectDenied(target, method),
        ]),

        ...[
          { method: WS_METHODS.serverCheckSecretSource, input: undefined },
          {
            method: WS_METHODS.deviceSimlockIdentity,
            input: {
              gatewayUrl: "https://pool.test",
              agentToken: { provider: "work", reference: "op://Work/Simlock/token" },
            },
          },
          {
            method: WS_METHODS.issueTrackersConnect,
            input: {
              tracker: "jira",
              token: { provider: "work", reference: "op://Work/Jira/token" },
            },
          },
        ].flatMap(({ method, input }) => [
          Commands.grant(target, [AuthOrchestrationOperateScope]),
          Commands.expectDenied(target, method, { input }),
          ...secretScopes.flatMap((missing) => [
            Commands.grant(
              target,
              secretScopes.filter((scope) => scope !== missing),
            ),
            Commands.expectDenied(target, method, { input, requiredScope: missing }),
          ]),
          Commands.grant(target, secretScopes),
          Commands.expectAllowed(target, method, { input }),
        ]),
      );
    },
  );

  it.effect(
    "evaluates dynamic input scopes and denies empty scopes while honoring granted scopes",
    () => {
      const target = Commands.host("target", { label: "Target Host" });
      const threadId = ThreadId.make("thread");
      const prepareInput = { cwd: "/repo", reference: "123", mode: "worktree", threadId };
      const stackedActions = [
        "commit",
        "push",
        "commit_push",
        "create_pr",
        "commit_push_pr",
      ] as const;

      return Story.make({ name: "permissions-dynamic-grants", hosts: [target] })(
        Commands.connect(target),

        Commands.grant(target, [AuthOrchestrationOperateScope]),
        Commands.expectDenied(target, WS_METHODS.vcsInit, {
          requiredScope: AuthSourceControlWriteScope,
        }),

        Commands.grant(target, [AuthSourceControlWriteScope]),
        Commands.expectAllowed(target, WS_METHODS.vcsInit),
        Commands.expectDenied(target, WS_METHODS.gitPreparePullRequestThread, {
          input: prepareInput,
          requiredScope: AuthOrchestrationOperateScope,
        }),
        Commands.expectAllowed(target, WS_METHODS.gitPreparePullRequestThread, {
          input: { ...prepareInput, threadId: undefined },
        }),
        ...stackedActions.flatMap((action) => {
          const input = { actionId: "action", cwd: "/repo", action };
          const withThread = { ...input, threadId };
          const readsThread = action === "create_pr" || action === "commit_push_pr";
          return [
            Commands.expectAllowed(target, WS_METHODS.gitRunStackedAction, { input }),
            readsThread
              ? Commands.expectDenied(target, WS_METHODS.gitRunStackedAction, {
                  input: withThread,
                  requiredScope: AuthOrchestrationReadScope,
                })
              : Commands.expectAllowed(target, WS_METHODS.gitRunStackedAction, {
                  input: withThread,
                }),
          ];
        }),

        Commands.grant(target, [AuthSourceControlWriteScope, AuthOrchestrationOperateScope]),
        Commands.expectAllowed(target, WS_METHODS.gitPreparePullRequestThread, {
          input: prepareInput,
        }),

        Commands.grant(target, [AuthSourceControlWriteScope, AuthOrchestrationReadScope]),
        ...stackedActions.map((action) =>
          Commands.expectAllowed(target, WS_METHODS.gitRunStackedAction, {
            input: { actionId: "action", cwd: "/repo", action, threadId },
          }),
        ),

        // A link hands out what its guest may do, so one that lets the guest send needs operate.
        Commands.grant(target, [AuthAccessWriteScope, AuthOrchestrationReadScope]),
        Commands.expectAllowed(target, WS_METHODS.guestShareCreate, { input: { threadId } }),
        Commands.expectDenied(target, WS_METHODS.guestShareCreate, {
          input: { threadId, access: "send" },
          requiredScope: AuthOrchestrationOperateScope,
        }),

        Commands.setSession(target, {
          authenticated: true,
          scopes: [],
        }),
        Commands.expectDenied(target, WS_METHODS.vcsInit, {
          requiredScope: AuthSourceControlWriteScope,
        }),

        Commands.setSession(target, {
          authenticated: true,
          scopes: [AuthSourceControlWriteScope],
        }),
        Commands.expectAllowed(target, WS_METHODS.vcsInit),

        Commands.setSession(target, null, { defaultScopes: [AuthSourceControlWriteScope] }),
        Commands.expectAllowed(target, WS_METHODS.vcsInit),
      );
    },
  );

  it.effect("suspends authorize while initial /api/auth/session is still in flight", () => {
    const target = Commands.host("target", { label: "Target Host" });

    return Story.make({ name: "permissions-gated-initial-session", hosts: [target] })(
      Commands.connect(target),
      Commands.gateSession(target, [AuthOrchestrationOperateScope]),
      Commands.authorize(target, WS_METHODS.scheduledTasksDelete, "start"),
      Commands.releaseSessionGate(target),
      Commands.authorize(target, WS_METHODS.scheduledTasksDelete, "await"),
    );
  });

  it.effect(
    "denies on session HTTP failure or unauthenticated state and preserves grants while refreshing",
    () => {
      const target = Commands.host("target", { label: "Target Host" });

      return Story.make({ name: "permissions-session-lifecycle-states", hosts: [target] })(
        Commands.connect(target),

        Commands.setSession(target, { httpStatus: 500 }, { expectTag: "Failure" }),
        Commands.expectDenied(target, WS_METHODS.scheduledTasksDelete),

        Commands.setSession(
          target,
          {
            authenticated: false,
            scopes: [AuthOrchestrationOperateScope],
          },
          { expectTag: "Success" },
        ),
        Commands.expectDenied(target, WS_METHODS.scheduledTasksDelete),

        Commands.grant(target, [AuthOrchestrationOperateScope], { expectTag: "Success" }),
        Commands.expectAllowed(target, WS_METHODS.scheduledTasksDelete),

        Commands.gateSession(target, [AuthOrchestrationOperateScope], { refresh: true }),
        Commands.expectAllowed(target, WS_METHODS.scheduledTasksDelete),
        Commands.releaseSessionGate(target, { awaitSettled: true }),
      );
    },
  );

  it.effect("guards peerLinks link and unlink commands per environment", () => {
    const target = Commands.host("target", { label: "Target Host" });
    const other = Commands.host("other", { label: "Other Host" });
    const linkInput = {
      url: PEER_SUMMARY.urls[0]!,
      pairingCode: "test-code",
      access: PEER_SUMMARY.access,
    };

    return Story.make({ name: "permissions-peer-links-guarding", hosts: [target, other] })(
      Commands.servePeerLinks(target, PEER_SUMMARY),
      Commands.connect(target),
      Commands.connect(other),
      Commands.grant(other, [AuthAccessWriteScope]),
      Commands.grant(target, [AuthAccessReadScope]),
      Commands.expectPeerLinks(target, []),

      Commands.peerLink(
        target,
        { action: "link", input: linkInput },
        { denied: AuthAccessWriteScope },
      ),

      Commands.grant(target, [AuthAccessReadScope, AuthAccessWriteScope]),
      Commands.peerLink(
        target,
        { action: "link", input: linkInput },
        { expectLinks: [PEER_SUMMARY] },
      ),

      Commands.grant(target, [AuthAccessReadScope]),
      Commands.peerLink(
        target,
        { action: "unlink", environmentId: PEER_SUMMARY.environmentId },
        { denied: AuthAccessWriteScope, expectLinks: [PEER_SUMMARY] },
      ),

      Commands.grant(target, [AuthAccessReadScope, AuthAccessWriteScope]),
      Commands.peerLink(
        target,
        { action: "unlink", environmentId: PEER_SUMMARY.environmentId },
        { expectLinks: [] },
      ),
    );
  });

  it.effect(
    "rejects direct requestGuarded and runStreamGuarded calls outside RpcPermissionGuard before socket",
    () => {
      const target = Commands.host("target", { label: "Target Host" });

      return Story.make({ name: "permissions-unguarded-rpc-rejection", hosts: [target] })(
        Commands.connect(target),
        Commands.expectUnguardedRejected(target, "unary", WS_METHODS.scheduledTasksDelete, {
          id: ScheduledTaskId.make("task"),
        }),
        Commands.expectUnguardedRejected(target, "stream", WS_METHODS.gitRunStackedAction, {
          actionId: "test-action",
          cwd: "/repo",
          action: "commit",
        }),
      );
    },
  );

  it.effect(
    "single-flights concurrent EnvironmentSessions.authorize calls and invalidates cache on credential rotation",
    () => {
      const target = Commands.host("target-auth-service", { label: "Auth Service Host" });

      const registration = (
        host: {
          readonly environmentId: EnvironmentId;
          readonly httpBaseUrl: string;
          readonly wsBaseUrl: string;
          readonly descriptor: { readonly label: string };
        },
        token: string,
      ) => {
        const connectionId = `bearer:${host.environmentId}`;
        return new BearerConnectionRegistration({
          target: new BearerConnectionTarget({
            environmentId: host.environmentId,
            label: host.descriptor.label,
            connectionId,
          }),
          profile: new BearerConnectionProfile({
            connectionId,
            environmentId: host.environmentId,
            label: host.descriptor.label,
            httpBaseUrl: host.httpBaseUrl,
            wsBaseUrl: host.wsBaseUrl,
          }),
          credential: new BearerConnectionCredential({ token }),
        });
      };

      return Story.make({
        name: "permissions-sessions-single-flight-and-rotation",
        hosts: [target],
      })(
        Story.do("register platform bearer v1 and wait until connected", (state) =>
          Effect.gen(function* () {
            yield* state.platform.setPlatformRegistrations([
              registration(state.host(target), "token-v1"),
            ]);
            yield* state.awaitState(target.environmentId, (s) => s.phase === "connected");
          }),
        ),
        Story.do(
          "coalesce concurrent authorize requests and invalidate cached grants on token replacement",
          (state) =>
            Effect.gen(function* () {
              const host = state.host(target);
              const sessions = Context.get(
                state.runtimeContext(),
                EnvironmentSessions.EnvironmentSessions,
              );
              const started = yield* Deferred.make<void>();
              const release = yield* Deferred.make<void>();
              let sessionFetches = 0;

              host.setHttpHandler("/api/auth/session", ({ headers }) =>
                Effect.gen(function* () {
                  sessionFetches += 1;
                  const auth = headers.get("authorization");
                  if (sessionFetches === 1) {
                    yield* Deferred.succeed(started, undefined);
                    yield* Deferred.await(release);
                  }
                  const scopes = auth === "Bearer token-v2" ? [AuthOrchestrationOperateScope] : [];
                  return Response.json({
                    authenticated: true,
                    auth: host.serverConfig.auth,
                    sessionMethod: "bearer-access-token",
                    role: "owner",
                    scopes,
                  });
                }),
              );

              // Three concurrent authorize calls must coalesce into one /api/auth/session request.
              const pending = yield* Effect.all(
                [
                  Effect.exit(
                    sessions.authorize(target.environmentId, WS_METHODS.scheduledTasksDelete),
                  ),
                  Effect.exit(
                    sessions.authorize(target.environmentId, WS_METHODS.scheduledTasksDelete),
                  ),
                  Effect.exit(
                    sessions.authorize(target.environmentId, WS_METHODS.scheduledTasksDelete),
                  ),
                ],
                { concurrency: "unbounded" },
              ).pipe(Effect.forkChild);
              yield* Deferred.await(started);
              yield* Deferred.succeed(release, undefined);
              const results = yield* Fiber.join(pending);
              expect(results.every(Exit.isFailure)).toBe(true);
              expect(sessionFetches).toBe(1);

              // Replacing the bearer credential on the same connected session must bust the 30s cache.
              const sessionBefore = Option.flatten(
                yield* sessions
                  .transportSession(target.environmentId)
                  .pipe(Stream.filter(Option.isSome), Stream.runHead),
              );
              yield* state.platform.setPlatformRegistrations([registration(host, "token-v2")]);
              yield* sessions.preparedConnection(target.environmentId).pipe(
                Stream.filter((prepared) =>
                  Option.exists(
                    prepared,
                    (conn) =>
                      conn.httpAuthorization?._tag === "Bearer" &&
                      conn.httpAuthorization.token === "token-v2",
                  ),
                ),
                Stream.runHead,
              );
              yield* sessions.authorize(target.environmentId, WS_METHODS.scheduledTasksDelete);
              expect(sessionFetches).toBe(2);
              const supervisorSessionAfter = yield* state
                .registry()
                .run(
                  target.environmentId,
                  EnvironmentSupervisor.EnvironmentSupervisor.pipe(
                    Effect.flatMap((supervisor) => SubscriptionRef.get(supervisor.session)),
                  ),
                );
              const sessionAfter = Option.flatten(
                yield* sessions
                  .transportSession(target.environmentId)
                  .pipe(Stream.filter(Option.isSome), Stream.runHead),
              );
              const generationAfter = yield* Stream.runHead(
                sessions.sessionGeneration(target.environmentId),
              );
              expect(Option.getOrNull(supervisorSessionAfter)).toBe(
                Option.getOrNull(sessionBefore),
              );
              expect(Option.getOrNull(sessionAfter)).toBe(Option.getOrNull(sessionBefore));
              expect(Option.getOrNull(generationAfter)).toBe(1);
            }),
        ),
      );
    },
  );
});
