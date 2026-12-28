import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthDiagnosticsReadScope,
  AuthFilesystemReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSourceControlWriteScope,
  AuthTerminalReadScope,
  AuthTerminalOperateScope,
  mcpClientScopes,
} from "@supaterm/contracts/auth";
import {
  CommandId,
  EnvironmentId,
  ProjectId,
  ThreadId,
  TurnItemId,
  MessageId,
  RunId,
} from "@supaterm/contracts/baseSchemas";
import { IssueTrackerKind } from "@supaterm/contracts/issue";
import { ORCHESTRATION_V2_WS_METHODS } from "@supaterm/contracts/orchestrationV2";
import { ProjectMutationError } from "@supaterm/contracts/project";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { WS_METHODS, WsRpcGroup } from "@supaterm/contracts/rpc";
import { SecretProviderId } from "@supaterm/contracts/secretReference";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as RpcTest from "effect/rpc/RpcTest";

import { projectCommandsForScopes } from "../ws.ts";
import {
  RPC_REQUIRED_SCOPES,
  requiredScopeForRpcMethod,
  requiredScopeForDeviceList,
} from "./RpcAuthorization.ts";
import * as RpcAuthorization from "./RpcAuthorization.ts";

describe("RPC authorization scopes", () => {
  it("declares exactly one scope for every RPC in the server group", () => {
    expect(new Set(Object.keys(RPC_REQUIRED_SCOPES))).toEqual(new Set(WsRpcGroup.requests.keys()));
  });

  it("keeps triage, which seeds an agent that reads logs and the database, behind operate scope", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.serverPrepareTriage)).toBe(
      AuthOrchestrationOperateScope,
    );
  });

  it("keeps answering an agent's secret request, which hands the agent a credential, behind operate scope", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.secretsAnswerRequest)).toBe(
      AuthOrchestrationOperateScope,
    );
  });

  it("separates passive terminal observation from operations that can change a shell", () => {
    for (const method of [WS_METHODS.terminalObserve, WS_METHODS.subscribeTerminalMetadata]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthTerminalReadScope);
    }
    for (const method of [
      WS_METHODS.terminalAttach,
      WS_METHODS.terminalOpen,
      WS_METHODS.terminalWrite,
      WS_METHODS.terminalResize,
      WS_METHODS.terminalClear,
      WS_METHODS.terminalClose,
      WS_METHODS.previewStopLocalServer,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthTerminalOperateScope);
    }
  });

  it("lets readers browse issues and keeps tracker writes and tracker settings behind their grants", () => {
    for (const method of [
      WS_METHODS.issuesList,
      WS_METHODS.issuesSummaries,
      WS_METHODS.issuesDetail,
      WS_METHODS.issuesComments,
      WS_METHODS.issuesTemplates,
      WS_METHODS.issuesCandidates,
      WS_METHODS.issuesLinkedThreads,
      WS_METHODS.issueTrackersList,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationReadScope);
    }
    for (const method of [
      WS_METHODS.issuesCreate,
      WS_METHODS.issuesComment,
      WS_METHODS.issuesUpdate,
      WS_METHODS.issuesSetState,
      WS_METHODS.issuesReact,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthSourceControlWriteScope);
    }
    for (const method of [WS_METHODS.issueTrackersConnect, WS_METHODS.issueTrackersBindProject]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthSettingsWriteScope);
    }
  });

  it("permits project layout commands only for sessions that may operate threads or terminals", () => {
    expect(projectCommandsForScopes([AuthSourceControlWriteScope])).toBe("request-not-permitted");
    expect(
      projectCommandsForScopes([AuthSourceControlWriteScope, AuthOrchestrationOperateScope]),
    ).toBe("permitted");
    expect(projectCommandsForScopes([AuthSourceControlWriteScope, AuthTerminalOperateScope])).toBe(
      "permitted",
    );
  });

  it("requires terminal operate scope to approve layout commands, excluding broad agent sessions", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.workspaceApproveLayoutCommands)).toBe(
      AuthTerminalOperateScope,
    );
    expect(mcpClientScopes("full-access")).not.toContain(AuthTerminalOperateScope);
  });

  it("lets readers inspect workflow runs while keeping steering behind operate scope", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.workflowsGet)).toBe(AuthOrchestrationReadScope);
    for (const method of [
      WS_METHODS.workflowsAnswer,
      WS_METHODS.workflowsResume,
      WS_METHODS.workflowsCancel,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationOperateScope);
    }
  });
});

it("requires operate permission for host retry while preserving read-only listing", () => {
  expect(requiredScopeForDeviceList({})).toBe(AuthOrchestrationReadScope);
  expect(requiredScopeForDeviceList({ retryHostId: "remote-host" })).toBe(
    AuthOrchestrationOperateScope,
  );
});

it("requires operate permission for tool updates even alongside a read-only check", () => {
  expect(requiredScopeForDeviceList({ updateTool: "agent", inspectOnly: true })).toBe(
    AuthOrchestrationOperateScope,
  );
  expect(requiredScopeForDeviceList({ updateTool: "hub" })).toBe(AuthOrchestrationOperateScope);
});

describe("RPC scope middleware", () => {
  const tested = [WS_METHODS.serverProbe, WS_METHODS.serverRetryResourceTelemetry] as const;
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
        !(tested as ReadonlyArray<string>).includes(tag),
    ),
  );

  it.effect.each([
    { scopes: [AuthOrchestrationReadScope], missing: AuthEnvironmentMaintainScope },
    {
      scopes: [AuthOrchestrationReadScope, AuthEnvironmentMaintainScope],
      missing: AuthDiagnosticsReadScope,
    },
  ])("rejects telemetry retry without $missing before its handler runs", ({ scopes, missing }) =>
    Effect.gen(function* () {
      const handled: Array<string> = [];
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverProbe, () => Effect.succeed({})),
            group.toLayerHandler(WS_METHODS.serverRetryResourceTelemetry, () =>
              Effect.sync(() => handled.push("retry")).pipe(Effect.andThen(Effect.never)),
            ),
            RpcAuthorization.layer(scopes),
          ),
        ),
      );

      expect(yield* client[WS_METHODS.serverProbe]({})).toEqual({});
      expect(
        yield* client[WS_METHODS.serverRetryResourceTelemetry]({}).pipe(Effect.flip),
      ).toMatchObject({
        _tag: "EnvironmentAuthorizationError",
        requiredScope: missing,
      });
      expect(handled).toEqual([]);
    }),
  );
});

it.effect("allows issue reads but requires a source-control grant before commenting", () =>
  Effect.gen(function* () {
    const tested = [WS_METHODS.issuesList, WS_METHODS.issuesComment] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
          !(tested as ReadonlyArray<string>).includes(tag),
      ),
    );
    const comments: string[] = [];
    const handlers = Layer.mergeAll(
      group.toLayerHandler(WS_METHODS.issuesList, () =>
        Effect.succeed({ entries: [], trackers: [], errors: [], viewers: {}, nextCursors: {} }),
      ),
      group.toLayerHandler(WS_METHODS.issuesComment, ({ body }) =>
        Effect.sync(() => {
          comments.push(body);
        }),
      ),
    );
    const reader = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthOrchestrationReadScope]))),
    );
    const comment = {
      projectId: ProjectId.make("web"),
      tracker: IssueTrackerKind.make("github"),
      scope: "acme/web",
      key: "42",
      body: "Repro attached.",
    };

    expect((yield* reader[WS_METHODS.issuesList]({ state: "open" })).entries).toEqual([]);
    expect(yield* reader[WS_METHODS.issuesComment](comment).pipe(Effect.flip)).toMatchObject({
      _tag: "EnvironmentAuthorizationError",
      requiredScope: AuthSourceControlWriteScope,
    });
    expect(comments).toEqual([]);

    const writer = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handlers,
          RpcAuthorization.layer([AuthOrchestrationReadScope, AuthSourceControlWriteScope]),
        ),
      ),
    );
    yield* writer[WS_METHODS.issuesComment](comment);
    expect(comments).toEqual(["Repro attached."]);
  }).pipe(Effect.scoped),
);

it.effect("reads a linked environment's thread only for a client that may read threads here", () =>
  Effect.gen(function* () {
    const linkedThreadTags = [
      WS_METHODS.peerLinksSubscribeThread,
      WS_METHODS.peerLinksThreadHistoryPage,
      WS_METHODS.peerLinksThreadItem,
      WS_METHODS.peerLinksNames,
    ] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof linkedThreadTags)[number]> =>
          !(linkedThreadTags as ReadonlyArray<string>).includes(tag),
      ),
    );
    const read: string[] = [];
    const input = {
      environmentId: EnvironmentId.make("environment-box"),
      threadId: ThreadId.make("thread:box"),
    };
    const handlers = group.toLayer({
      [WS_METHODS.peerLinksSubscribeThread]: ({ threadId }) =>
        Stream.sync(() => {
          read.push(threadId);
          return { kind: "synchronized" as const };
        }),
      [WS_METHODS.peerLinksThreadHistoryPage]: () => Effect.die("unused"),
      [WS_METHODS.peerLinksThreadItem]: ({ threadId }) =>
        Effect.sync(() => {
          read.push(threadId);
          return { item: null };
        }),
      // A thread link resolves to the linked environment by its name.
      [WS_METHODS.peerLinksNames]: () =>
        Effect.succeed({ links: [{ environmentId: input.environmentId, label: "Box" }] }),
    });
    // Managing links and writing settings here say nothing about reading threads.
    const outsider = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handlers,
          RpcAuthorization.layer([AuthAccessWriteScope, AuthSettingsWriteScope]),
        ),
      ),
    );
    const refused = {
      _tag: "EnvironmentAuthorizationError",
      requiredScope: AuthOrchestrationReadScope,
    };
    expect(
      yield* outsider[WS_METHODS.peerLinksSubscribeThread](input).pipe(
        Stream.runCollect,
        Effect.flip,
      ),
    ).toMatchObject(refused);
    expect(
      yield* outsider[WS_METHODS.peerLinksThreadItem]({
        ...input,
        itemId: TurnItemId.make("item:1"),
      }).pipe(Effect.flip),
    ).toMatchObject(refused);
    expect(
      yield* outsider[WS_METHODS.peerLinksThreadHistoryPage]({ ...input, cursor: "c" }).pipe(
        Effect.flip,
      ),
    ).toMatchObject(refused);
    expect(read).toEqual([]);
    expect(yield* outsider[WS_METHODS.peerLinksNames]({}).pipe(Effect.flip)).toMatchObject({
      requiredScope: AuthOrchestrationReadScope,
    });

    const reader = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthOrchestrationReadScope]))),
    );
    expect(
      Array.from(yield* reader[WS_METHODS.peerLinksSubscribeThread](input).pipe(Stream.runCollect)),
    ).toEqual([{ kind: "synchronized" }]);
    expect(read).toEqual([input.threadId]);
    expect((yield* reader[WS_METHODS.peerLinksNames]({})).links).toEqual([
      { environmentId: input.environmentId, label: "Box" },
    ]);
  }).pipe(Effect.scoped),
);

it.effect("pairs a client with a linked environment only for one that may hand out access", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.peerLinksPairClient
        > => tag !== WS_METHODS.peerLinksPairClient,
      ),
    );
    let asked = 0;
    const environmentId = EnvironmentId.make("environment-box");
    const handlers = group.toLayerHandler(WS_METHODS.peerLinksPairClient, () =>
      Effect.sync(() => {
        asked++;
        return {
          type: "unsupported" as const,
          reason: "link_access" as const,
          environmentId,
          label: "Box",
          urls: [],
        };
      }),
    );
    // Running agents and reading the access list do not include handing access out.
    const operator = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handlers,
          RpcAuthorization.layer([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]),
        ),
      ),
    );
    expect(
      yield* operator[WS_METHODS.peerLinksPairClient]({ environmentId }).pipe(Effect.flip),
    ).toMatchObject({
      _tag: "EnvironmentAuthorizationError",
      requiredScope: AuthAccessWriteScope,
    });
    expect(asked).toBe(0);

    const manager = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([AuthAccessWriteScope]))),
    );
    expect((yield* manager[WS_METHODS.peerLinksPairClient]({ environmentId })).type).toBe(
      "unsupported",
    );
    expect(asked).toBe(1);
  }).pipe(Effect.scoped),
);

it.effect("moving a thread once does not authorize saving the link permission", () =>
  Effect.gen(function* () {
    const method = WS_METHODS.threadHandoffStart;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof method> => tag !== method,
      ),
    );
    const input = { environmentId: EnvironmentId.make("box"), threadId: ThreadId.make("thread") };
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          group.toLayerHandler(method, () =>
            Effect.succeed({
              state: "pending" as const,
              environmentId: input.environmentId,
              label: "Box",
              handoffId: "move",
            }),
          ),
          RpcAuthorization.layer([AuthOrchestrationOperateScope]),
        ),
      ),
    );
    expect((yield* client[method](input)).state).toBe("pending");
    expect(
      yield* Effect.flip(client[method]({ ...input, rememberLink: yield* DateTime.now })),
    ).toMatchObject({ requiredScope: AuthAccessWriteScope });
  }).pipe(Effect.scoped),
);

it.effect("gets a link pairing code only at an access the client holds here", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.peerLinksPairLink> =>
          tag !== WS_METHODS.peerLinksPairLink,
      ),
    );
    let asked = 0;
    const environmentId = EnvironmentId.make("environment-box");
    const handlers = group.toLayerHandler(WS_METHODS.peerLinksPairLink, () =>
      Effect.sync(() => {
        asked++;
        return {
          type: "unsupported" as const,
          reason: "link_access" as const,
          environmentId,
          label: "Box",
          urls: [],
        };
      }),
    );
    const clientWith = (scopes: Parameters<typeof RpcAuthorization.layer>[0]) =>
      RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer(scopes))),
      );

    // Managing access here is not running agents here, so it cannot hand a link that does.
    const manager = yield* clientWith([AuthAccessWriteScope]);
    expect(
      yield* manager[WS_METHODS.peerLinksPairLink]({ environmentId, access: "full-access" }).pipe(
        Effect.flip,
      ),
    ).toMatchObject({
      _tag: "EnvironmentAuthorizationError",
      requiredScope: AuthOrchestrationReadScope,
    });
    const reader = yield* clientWith([AuthAccessWriteScope, AuthOrchestrationReadScope]);
    expect(
      yield* reader[WS_METHODS.peerLinksPairLink]({ environmentId, access: "auto" }).pipe(
        Effect.flip,
      ),
    ).toMatchObject({ requiredScope: AuthOrchestrationOperateScope });
    expect(asked).toBe(0);

    expect(
      (yield* reader[WS_METHODS.peerLinksPairLink]({ environmentId, access: "read-only" })).type,
    ).toBe("unsupported");
    const owner = yield* clientWith([
      AuthAccessWriteScope,
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
      AuthSettingsWriteScope,
      AuthSourceControlWriteScope,
    ]);
    expect(
      (yield* owner[WS_METHODS.peerLinksPairLink]({ environmentId, access: "full-access" })).type,
    ).toBe("unsupported");
    expect(asked).toBe(2);
  }).pipe(Effect.scoped),
);

describe("settings mutation authorization", () => {
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (
        tag,
      ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.serverUpdateSettings> =>
        tag !== WS_METHODS.serverUpdateSettings,
    ),
  );
  const providerInstanceMutation = {
    operation: "remove" as const,
    instanceId: ProviderInstanceId.make("codex_work"),
  };

  it.effect("allows provider-only mutations while denying mixed settings without their grant", () =>
    Effect.gen(function* () {
      let handled = 0;
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverUpdateSettings, () =>
              Effect.sync(() => {
                handled++;
                return DEFAULT_SERVER_SETTINGS;
              }),
            ),
            RpcAuthorization.layer([AuthProvidersManageScope]),
          ),
        ),
      );
      yield* client[WS_METHODS.serverUpdateSettings]({ patch: {}, providerInstanceMutation });
      expect(handled).toBe(1);
      yield* client[WS_METHODS.serverUpdateSettings]({ patch: { autoUpdateProviders: true } });
      expect(handled).toBe(2);
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { removeProjectMcpServer: { projectId: ProjectId.make("project"), name: "docs" } },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthSettingsWriteScope });
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: {
            setProjectMcpServer: {
              projectId: ProjectId.make("project"),
              name: "docs",
              server: {
                enabled: true,
                transport: { type: "stdio", command: "docs-mcp", args: [], env: [] },
              },
            },
          },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthSettingsWriteScope });
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { defaultRuntimeMode: "full-access" },
          providerInstanceMutation,
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthSettingsWriteScope });
      // Removing a secret provider clears settings fields that read from it.
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { secretProviders: { [SecretProviderId.make("personal")]: null } },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthSettingsWriteScope });
      expect(handled).toBe(2);
    }),
  );

  it.effect("switches the preview tunnel only with access:write", () =>
    Effect.gen(function* () {
      let handled = 0;
      const makeClient = (scopes: Parameters<typeof RpcAuthorization.layer>[0]) =>
        RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.mergeAll(
              group.toLayerHandler(WS_METHODS.serverUpdateSettings, () =>
                Effect.sync(() => {
                  handled++;
                  return DEFAULT_SERVER_SETTINGS;
                }),
              ),
              RpcAuthorization.layer(scopes),
            ),
          ),
        );
      const patch = { enablePreviewTunnel: false };
      const settingsWriter = yield* makeClient([AuthSettingsWriteScope]);
      expect(
        yield* settingsWriter[WS_METHODS.serverUpdateSettings]({ patch }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthAccessWriteScope });
      expect(handled).toBe(0);
      const accessWriter = yield* makeClient([AuthAccessWriteScope]);
      yield* accessWriter[WS_METHODS.serverUpdateSettings]({ patch });
      expect(handled).toBe(1);
    }),
  );

  it.effect("saving project scripts needs task operation as well as the settings grant", () =>
    Effect.gen(function* () {
      const projectId = ProjectId.make("project-1");
      const scripts = [
        {
          id: "setup",
          name: "Setup",
          command: "pnpm install",
          icon: "play" as const,
          runOnWorktreeCreate: true,
        },
      ];
      const update = (
        scopes: Parameters<typeof RpcAuthorization.layer>[0],
        settings?: Parameters<typeof RpcAuthorization.layer>[1],
      ) => {
        let handled = 0;
        return RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.mergeAll(
              group.toLayerHandler(WS_METHODS.serverUpdateSettings, () =>
                Effect.sync(() => {
                  handled++;
                  return DEFAULT_SERVER_SETTINGS;
                }),
              ),
              RpcAuthorization.layer(scopes, settings),
            ),
          ),
          Effect.map((client) => ({ client, handled: () => handled })),
        );
      };
      const patches = [
        { defaultProjectScripts: scripts },
        { projectSettingsOverrides: { [projectId]: { defaultProjectScripts: scripts } } },
      ];

      const settingsOnly = yield* update([AuthSettingsWriteScope]);
      for (const patch of patches) {
        expect(
          yield* settingsOnly.client[WS_METHODS.serverUpdateSettings]({ patch }).pipe(Effect.flip),
        ).toMatchObject({ requiredScope: AuthOrchestrationOperateScope });
      }
      expect(settingsOnly.handled()).toBe(0);
      // Settings that carry no script stay with the settings grant alone.
      yield* settingsOnly.client[WS_METHODS.serverUpdateSettings]({
        patch: {
          defaultAutoPull: true,
          projectSettingsOverrides: { [projectId]: { defaultAutoPull: true } },
        },
      });
      expect(settingsOnly.handled()).toBe(1);

      const operator = yield* update([AuthSettingsWriteScope, AuthOrchestrationOperateScope]);
      for (const patch of patches) {
        yield* operator.client[WS_METHODS.serverUpdateSettings]({ patch });
      }
      expect(operator.handled()).toBe(patches.length);

      // Clients resend a project's whole entry, so a saved script rides along unchanged.
      const saved = yield* update(
        [AuthSettingsWriteScope],
        Effect.succeed({
          ...DEFAULT_SERVER_SETTINGS,
          defaultProjectScripts: scripts,
          projectSettingsOverrides: { [projectId]: { defaultProjectScripts: scripts } },
        }),
      );
      for (const patch of patches) {
        yield* saved.client[WS_METHODS.serverUpdateSettings]({
          patch: { ...patch, responseStreamingMode: "turn" },
        });
      }
      expect(saved.handled()).toBe(patches.length);
      const edited = [{ ...scripts[0]!, command: "pnpm build" }];
      for (const patch of [
        { defaultProjectScripts: edited },
        { projectSettingsOverrides: { [projectId]: { defaultProjectScripts: edited } } },
      ]) {
        expect(
          yield* saved.client[WS_METHODS.serverUpdateSettings]({ patch }).pipe(Effect.flip),
        ).toMatchObject({ requiredScope: AuthOrchestrationOperateScope });
      }
      expect(saved.handled()).toBe(patches.length);

      // Dropping a project's empty override brings the environment's scripts back for it.
      const inherited = yield* update(
        [AuthSettingsWriteScope, AuthProvidersManageScope],
        Effect.succeed({
          ...DEFAULT_SERVER_SETTINGS,
          defaultProjectScripts: scripts,
          projectSettingsOverrides: { [projectId]: { defaultProjectScripts: [] } },
        }),
      );
      for (const patch of [
        { projectSettingsOverrides: { [projectId]: null } },
        { projectSettingsOverrides: { [projectId]: { defaultAutoPull: true } } },
        { projectSettingsOverrideRemovals: { [projectId]: ["defaultProjectScripts" as const] } },
      ]) {
        expect(
          yield* inherited.client[WS_METHODS.serverUpdateSettings]({ patch }).pipe(Effect.flip),
        ).toMatchObject({ requiredScope: AuthOrchestrationOperateScope });
      }
      yield* inherited.client[WS_METHODS.serverUpdateSettings]({
        patch: {
          projectSettingsOverrides: {
            [projectId]: { defaultProjectScripts: [], defaultAutoPull: true },
          },
          projectSettingsOverrideRemovals: { [projectId]: ["responseStreamingMode"] },
        },
      });
      expect(inherited.handled()).toBe(1);

      // Turning a supaterm.json script on or off changes which one the host runs.
      const turnedOff = yield* update(
        [AuthSettingsWriteScope, AuthProvidersManageScope],
        Effect.succeed({
          ...DEFAULT_SERVER_SETTINGS,
          projectSettingsOverrides: { [projectId]: { disabledFileScripts: ["Setup"] } },
        }),
      );
      for (const entry of [
        null,
        { disabledFileScripts: [] },
        { disabledFileScripts: ["Setup", "Clean"] },
      ]) {
        expect(
          yield* turnedOff.client[WS_METHODS.serverUpdateSettings]({
            patch: { projectSettingsOverrides: { [projectId]: entry } },
          }).pipe(Effect.flip),
        ).toMatchObject({ requiredScope: AuthOrchestrationOperateScope });
      }
      for (const entry of [
        { defaultAutoPull: true },
        { disabledFileScripts: ["Setup"], defaultAutoPull: true },
      ]) {
        yield* turnedOff.client[WS_METHODS.serverUpdateSettings]({
          patch: { projectSettingsOverrides: { [projectId]: entry } },
        });
      }
      expect(turnedOff.handled()).toBe(2);
    }),
  );

  it.effect("does not let a settings grant switch a project's providers", () =>
    Effect.gen(function* () {
      let handled = 0;
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverUpdateSettings, () =>
              Effect.sync(() => {
                handled++;
                return DEFAULT_SERVER_SETTINGS;
              }),
            ),
            RpcAuthorization.layer([AuthSettingsWriteScope]),
          ),
        ),
      );
      const projectId = ProjectId.make("project-a");
      yield* client[WS_METHODS.serverUpdateSettings]({
        patch: { projectSettingsOverrides: { [projectId]: { defaultAutoPull: true } } },
      });
      expect(handled).toBe(1);
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: {
            projectSettingsOverrides: {
              [projectId]: {
                defaultAutoPull: true,
                providerInstances: { [providerInstanceMutation.instanceId]: { enabled: true } },
              },
            },
          },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthProvidersManageScope });
      expect(handled).toBe(1);
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { projectSettingsOverrides: { [projectId]: null } },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthProvidersManageScope });
      expect(handled).toBe(1);
    }),
  );

  it.effect("does not let a settings grant create or remove providers", () =>
    Effect.gen(function* () {
      let handled = false;
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverUpdateSettings, () =>
              Effect.sync(() => {
                handled = true;
                return DEFAULT_SERVER_SETTINGS;
              }),
            ),
            RpcAuthorization.layer([AuthSettingsWriteScope]),
          ),
        ),
      );
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: {},
          providerInstanceMutation,
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthProvidersManageScope });
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { removeProjectMcpServer: { projectId: ProjectId.make("project"), name: "docs" } },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthProvidersManageScope });
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { secretProviders: { [SecretProviderId.make("personal")]: null } },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthProvidersManageScope });
      // A reference names any secret the store holds, and the host entry names where it goes.
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: {
            sourceControlHosts: {
              github: {
                tokens: {
                  "github.com": {
                    provider: SecretProviderId.make("personal"),
                    reference: "op://Private/OpenAI/credential",
                  },
                },
              },
            },
          },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthProvidersManageScope });
      // Settings fields that store a reference beside an empty value arrive here decoded.
      const reference = {
        provider: SecretProviderId.make("personal"),
        reference: "op://Private/Expo/token",
      };
      for (const patch of [
        {
          simlockDeviceHosts: [
            {
              kind: "simlock" as const,
              id: "pool",
              label: "Pool",
              gatewayUrl: "https://pool.test",
              agentToken: reference,
              maxLeases: 2,
              maxLeaseMinutes: 60,
            },
          ],
        },
        {
          easDeviceHosts: [
            {
              kind: "eas" as const,
              id: "eas",
              label: "Expo Simulators",
              accessToken: reference,
              maxSessionMinutes: 30,
              idleMinutes: 10,
              maxConcurrentSessions: 2,
            },
          ],
        },
        {
          providerInstances: {
            [ProviderInstanceId.make("codex_work")]: {
              driver: ProviderDriverKind.make("codex"),
              environment: [{ name: "OPENAI_API_KEY", value: reference, sensitive: true }],
            },
          },
        },
      ]) {
        expect(
          yield* client[WS_METHODS.serverUpdateSettings]({ patch }).pipe(Effect.flip),
        ).toMatchObject({ requiredScope: AuthProvidersManageScope });
      }
      expect(handled).toBe(false);
    }),
  );
});

it.effect(
  "requires provider management to check device credentials or connect an issue tracker with a named secret",
  () =>
    Effect.gen(function* () {
      const group = WsRpcGroup.omit(
        ...[...WsRpcGroup.requests.keys()].filter(
          (
            tag,
          ): tag is Exclude<
            keyof typeof RPC_REQUIRED_SCOPES,
            | typeof WS_METHODS.deviceEasAccount
            | typeof WS_METHODS.deviceSimlockIdentity
            | typeof WS_METHODS.issueTrackersConnect
          > =>
            tag !== WS_METHODS.deviceEasAccount &&
            tag !== WS_METHODS.deviceSimlockIdentity &&
            tag !== WS_METHODS.issueTrackersConnect,
        ),
      );
      let handled = 0;
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.issueTrackersConnect, () =>
              Effect.die("Unexpected tracker credential probe"),
            ),
            group.toLayerHandler(WS_METHODS.deviceSimlockIdentity, () =>
              Effect.sync(() => {
                handled++;
                return {
                  gatewayUrl: "https://pool.test",
                  signedInAs: "agent",
                  tokenSource: "entered" as const,
                };
              }),
            ),
            group.toLayerHandler(WS_METHODS.deviceEasAccount, () =>
              Effect.sync(() => {
                handled++;
                return { signedInAs: "agent", credentialSource: "settings" as const, apps: [] };
              }),
            ),
            RpcAuthorization.layer([AuthSettingsWriteScope]),
          ),
        ),
      );
      expect(
        yield* client[WS_METHODS.issueTrackersConnect]({
          tracker: IssueTrackerKind.make("jira"),
          token: { provider: SecretProviderId.make("work"), reference: "op://Work/Jira/token" },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthProvidersManageScope });
      yield* client[WS_METHODS.deviceSimlockIdentity]({
        gatewayUrl: "https://pool.test",
        agentToken: "typed-token",
      });
      expect(handled).toBe(1);
      expect(
        yield* client[WS_METHODS.deviceSimlockIdentity]({
          gatewayUrl: "https://pool.test",
          agentToken: {
            provider: SecretProviderId.make("personal"),
            reference: "op://Private/Simlock/token",
          },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthProvidersManageScope });
      expect(handled).toBe(1);
      yield* client[WS_METHODS.deviceEasAccount]({ accessToken: "typed-token" });
      expect(handled).toBe(2);
      expect(
        yield* client[WS_METHODS.deviceEasAccount]({
          accessToken: {
            provider: SecretProviderId.make("personal"),
            reference: "op://Private/Expo/token",
          },
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredScope: AuthProvidersManageScope });
      expect(handled).toBe(2);
    }),
);

it.effect("answering a secret request with a reference needs provider management", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.secretsAnswerRequest
        > => tag !== WS_METHODS.secretsAnswerRequest,
      ),
    );
    const handled: string[] = [];
    const handler = group.toLayerHandler(WS_METHODS.secretsAnswerRequest, ({ answer }) =>
      Effect.sync(() => {
        handled.push(answer.type);
      }),
    );
    const clientWith = (...scopes: Parameters<typeof RpcAuthorization.layer>[0]) =>
      RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handler, RpcAuthorization.layer(scopes))),
      );
    const request = { threadId: ThreadId.make("thread"), turnItemId: TurnItemId.make("item") };
    const reference = {
      type: "reference" as const,
      reference: {
        provider: SecretProviderId.make("personal"),
        reference: "op://Private/OpenAI/credential",
      },
    };

    const operate = yield* clientWith(AuthOrchestrationOperateScope);
    expect(
      yield* operate[WS_METHODS.secretsAnswerRequest]({ ...request, answer: reference }).pipe(
        Effect.flip,
      ),
    ).toMatchObject({ requiredScope: AuthProvidersManageScope });
    expect(handled).toEqual([]);
    // Typed values stay with the scope that runs the thread, whatever the fields are called.
    yield* operate[WS_METHODS.secretsAnswerRequest]({
      ...request,
      answer: { type: "save", secret: "typed-value" },
    });
    yield* operate[WS_METHODS.secretsAnswerRequest]({
      ...request,
      answer: { type: "save", values: { provider: "personal", reference: "typed-value" } },
    });
    expect(handled).toEqual(["save", "save"]);

    const manage = yield* clientWith(AuthOrchestrationOperateScope, AuthProvidersManageScope);
    yield* manage[WS_METHODS.secretsAnswerRequest]({ ...request, answer: reference });
    expect(handled).toEqual(["save", "save", "reference"]);
    const manageOnly = yield* clientWith(AuthProvidersManageScope);
    expect(
      yield* manageOnly[WS_METHODS.secretsAnswerRequest]({ ...request, answer: reference }).pipe(
        Effect.flip,
      ),
    ).toMatchObject({ requiredScope: AuthOrchestrationOperateScope });
  }),
);

it.effect("storing a pasted secret from a reference needs provider management", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.secretsStorePasted> =>
          tag !== WS_METHODS.secretsStorePasted,
      ),
    );
    const handled: string[] = [];
    const handler = group.toLayerHandler(WS_METHODS.secretsStorePasted, (input) =>
      Effect.sync(() => {
        handled.push("reference" in input ? "reference" : "value");
        return { file: "/secrets/files/0" };
      }),
    );
    const clientWith = (...scopes: Parameters<typeof RpcAuthorization.layer>[0]) =>
      RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handler, RpcAuthorization.layer(scopes))),
      );
    const threadId = ThreadId.make("thread");
    const reference = {
      threadId,
      reference: {
        provider: SecretProviderId.make("personal"),
        reference: "op://Private/OpenAI/credential",
      },
    };

    const operate = yield* clientWith(AuthOrchestrationOperateScope);
    expect(
      yield* operate[WS_METHODS.secretsStorePasted](reference).pipe(Effect.flip),
    ).toMatchObject({ requiredScope: AuthProvidersManageScope });
    yield* operate[WS_METHODS.secretsStorePasted]({ threadId, value: "typed-value" });
    expect(handled).toEqual(["value"]);

    const manage = yield* clientWith(AuthOrchestrationOperateScope, AuthProvidersManageScope);
    yield* manage[WS_METHODS.secretsStorePasted](reference);
    expect(handled).toEqual(["value", "reference"]);
  }),
);

it.effect("requires task permission before attaching a prepared worktree to a thread", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.gitPreparePullRequestThread
        > => tag !== WS_METHODS.gitPreparePullRequestThread,
      ),
    );
    let handled = false;
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(WS_METHODS.gitPreparePullRequestThread, () =>
            Effect.sync(() => {
              handled = true;
            }).pipe(Effect.andThen(Effect.never)),
          ),
          RpcAuthorization.layer([AuthSourceControlWriteScope]),
        ),
      ),
    );
    expect(
      yield* client[WS_METHODS.gitPreparePullRequestThread]({
        cwd: "/repo",
        reference: "42",
        mode: "worktree",
        threadId: ThreadId.make("thread"),
      }).pipe(Effect.flip),
    ).toMatchObject({ requiredScope: AuthOrchestrationOperateScope });
    expect(handled).toBe(false);
  }),
);

describe("thread context authorization", () => {
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (
        tag,
      ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.gitRunStackedAction> =>
        tag !== WS_METHODS.gitRunStackedAction,
    ),
  );

  it.effect.each(["commit", "push", "commit_push", "create_pr", "commit_push_pr"] as const)(
    "%s needs thread read permission only when generating a PR from a thread",
    (action) =>
      Effect.gen(function* () {
        const handled: string[] = [];
        const handler = group.toLayerHandler(WS_METHODS.gitRunStackedAction, ({ actionId }) =>
          Stream.fromEffect(Effect.sync(() => handled.push(actionId))).pipe(Stream.drain),
        );
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.merge(handler, RpcAuthorization.layer([AuthSourceControlWriteScope])),
          ),
        );
        const input = { actionId: "without-thread", cwd: "/repo", action };
        const withThread = { ...input, actionId: "with-thread", threadId: ThreadId.make("thread") };
        yield* Stream.runDrain(client[WS_METHODS.gitRunStackedAction](input));
        if (action === "create_pr" || action === "commit_push_pr") {
          expect(
            yield* Stream.runDrain(client[WS_METHODS.gitRunStackedAction](withThread)).pipe(
              Effect.flip,
            ),
          ).toMatchObject({ requiredScope: AuthOrchestrationReadScope });
          expect(handled).toEqual(["without-thread"]);
        } else {
          yield* Stream.runDrain(client[WS_METHODS.gitRunStackedAction](withThread));
          expect(handled).toEqual(["without-thread", "with-thread"]);
        }
        const reader = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.merge(
              handler,
              RpcAuthorization.layer([AuthSourceControlWriteScope, AuthOrchestrationReadScope]),
            ),
          ),
        );
        yield* Stream.runDrain(
          reader[WS_METHODS.gitRunStackedAction]({ ...withThread, actionId: "allowed" }),
        );
        expect(handled.at(-1)).toBe("allowed");
      }),
  );
});

it.effect("separates host file URLs from readable attachment URLs", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.assetsCreateUrl> =>
          tag !== WS_METHODS.assetsCreateUrl,
      ),
    );
    let handled = 0;
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(WS_METHODS.assetsCreateUrl, () =>
            Effect.sync(() => {
              handled++;
              return { relativeUrl: "/api/assets/file", expiresAt: 1 };
            }),
          ),
          RpcAuthorization.layer([AuthOrchestrationReadScope]),
        ),
      ),
    );
    yield* client[WS_METHODS.assetsCreateUrl]({
      resource: { _tag: "attachment", attachmentId: "image" },
    });
    yield* client[WS_METHODS.assetsCreateUrl]({
      resource: { _tag: "native-app-icon", app: { _tag: "app-id", appId: "com.apple.calculator" } },
    });
    yield* client[WS_METHODS.assetsCreateUrl]({
      resource: { _tag: "environment-theme-background", themeId: "nightfall" },
    });
    for (const resource of [
      { _tag: "workspace-file", threadId: ThreadId.make("thread"), path: "file.txt" },
      { _tag: "media-file", threadId: ThreadId.make("thread"), path: "/repo/image.png" },
      { _tag: "draft-workspace-file", cwd: "/repo", path: "file.txt" },
      { _tag: "native-app-icon", app: { _tag: "app-path", path: "/private/Secret.app" } },
    ] as const) {
      expect(
        yield* client[WS_METHODS.assetsCreateUrl]({ resource }).pipe(Effect.flip),
      ).toMatchObject({
        requiredScope: AuthFilesystemReadScope,
      });
    }
    expect(handled).toBe(3);
  }),
);

it.effect("sends OTLP endpoint checks only for connections that can save the endpoints", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.serverCheckOtlpEndpoint
        > => tag !== WS_METHODS.serverCheckOtlpEndpoint,
      ),
    );
    const checked: string[] = [];
    const makeClient = (scopes: Parameters<typeof RpcAuthorization.layer>[0]) =>
      RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverCheckOtlpEndpoint, (input) =>
              Effect.sync(() => {
                checked.push(input.url);
                return { _tag: "Accepted" as const, latencyMs: 1 };
              }),
            ),
            RpcAuthorization.layer(scopes),
          ),
        ),
      );
    const input = { signal: "traces" as const, url: "http://collector.internal:4318/v1/traces" };

    const operator = yield* makeClient([
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
      AuthDiagnosticsReadScope,
    ]);
    expect(
      yield* operator[WS_METHODS.serverCheckOtlpEndpoint](input).pipe(Effect.flip),
    ).toMatchObject({ requiredScope: AuthSettingsWriteScope });
    expect(checked).toEqual([]);

    const settingsWriter = yield* makeClient([AuthOrchestrationReadScope, AuthSettingsWriteScope]);
    expect(yield* settingsWriter[WS_METHODS.serverCheckOtlpEndpoint](input)).toEqual({
      _tag: "Accepted",
      latencyMs: 1,
    });
    expect(checked).toEqual([input.url]);
  }),
);

it.effect("checks a secret reference only for connections that can manage providers", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.serverCheckSecretSource
        > => tag !== WS_METHODS.serverCheckSecretSource,
      ),
    );
    let checked = 0;
    const makeClient = (scopes: Parameters<typeof RpcAuthorization.layer>[0]) =>
      RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverCheckSecretSource, () =>
              Effect.sync(() => {
                checked++;
                return { _tag: "Resolved" as const };
              }),
            ),
            RpcAuthorization.layer(scopes),
          ),
        ),
      );
    const input = {
      source: {
        provider: SecretProviderId.make("personal"),
        reference: "op://Private/OpenAI/credential",
      },
    };

    const operator = yield* makeClient([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]);
    expect(
      yield* operator[WS_METHODS.serverCheckSecretSource](input).pipe(Effect.flip),
    ).toMatchObject({ requiredScope: AuthSettingsWriteScope });
    expect(checked).toBe(0);

    const settingsWriter = yield* makeClient([AuthSettingsWriteScope]);
    expect(
      yield* settingsWriter[WS_METHODS.serverCheckSecretSource](input).pipe(Effect.flip),
    ).toMatchObject({ requiredScope: AuthProvidersManageScope });
    expect(checked).toBe(0);

    const providerManager = yield* makeClient([AuthSettingsWriteScope, AuthProvidersManageScope]);
    expect(yield* providerManager[WS_METHODS.serverCheckSecretSource](input)).toEqual({
      _tag: "Resolved",
    });
    expect(checked).toBe(1);
  }),
);

it.effect("requires settings permission before a project mutation that carries scripts", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.projectsMutate> =>
          tag !== WS_METHODS.projectsMutate,
      ),
    );
    const handled: string[] = [];
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(WS_METHODS.projectsMutate, (mutation) =>
            Effect.sync(() => handled.push(mutation.type)).pipe(
              Effect.andThen(
                Effect.fail(
                  new ProjectMutationError({ commandId: mutation.commandId, message: "handled" }),
                ),
              ),
            ),
          ),
          RpcAuthorization.layer([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]),
        ),
      ),
    );
    const commandId = CommandId.make("command-1");
    const projectId = ProjectId.make("project-1");
    expect(
      yield* client[WS_METHODS.projectsMutate]({
        type: "project.update",
        commandId,
        projectId,
        scripts: [],
      }).pipe(Effect.flip),
    ).toMatchObject({ requiredScope: AuthSettingsWriteScope });
    expect(handled).toEqual([]);
    expect(
      yield* client[WS_METHODS.projectsMutate]({
        type: "project.update",
        commandId,
        projectId,
        title: "Renamed",
      }).pipe(Effect.flip),
    ).toMatchObject({ _tag: "ProjectMutationError" });
    expect(
      yield* client[WS_METHODS.projectsMutate]({
        type: "project.delete",
        commandId,
        projectId,
      }).pipe(Effect.flip),
    ).toMatchObject({ _tag: "ProjectMutationError" });
    expect(handled).toEqual(["project.update", "project.delete"]);
  }),
);

it.effect("requires provider management to send /logout through chat", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof ORCHESTRATION_V2_WS_METHODS.dispatchCommand
        > => tag !== ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
      ),
    );
    const handled: string[] = [];
    const handler = group.toLayerHandler(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, (command) =>
      Effect.sync(() => {
        handled.push(command.commandId);
        return { sequence: 1 };
      }),
    );
    const message = (commandId: string, text: string) => ({
      type: "message.dispatch" as const,
      createdBy: "user" as const,
      creationSource: "web" as const,
      commandId: CommandId.make(commandId),
      threadId: ThreadId.make("thread"),
      messageId: MessageId.make(commandId),
      text,
      attachments: [],
      dispatchMode: { type: "start_immediately" as const },
    });
    const edit = (commandId: string) => ({
      type: "queued-run.edit" as const,
      commandId: CommandId.make(commandId),
      threadId: ThreadId.make("thread"),
      runId: RunId.make("run"),
      text: "/logout",
    });
    // With an attachment, `/logout` reaches the provider as a prompt, not a sign-out.
    const attachments = [
      { type: "image" as const, id: "shot", name: "shot.png", mimeType: "image/png", sizeBytes: 1 },
    ];
    const operator = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handler, RpcAuthorization.layer([AuthOrchestrationOperateScope]))),
    );
    const dispatch = operator[ORCHESTRATION_V2_WS_METHODS.dispatchCommand];
    yield* dispatch(message("hello", "hello"));
    yield* dispatch({ ...message("attached", "/logout"), attachments });
    yield* dispatch({ ...edit("attached-edit"), attachments });
    // This edit keeps the queued attachments; message intake decides it.
    yield* dispatch(edit("kept-attachments-edit"));
    for (const command of [message("logout", " /LOGOUT "), { ...edit("edit"), attachments: [] }]) {
      expect(yield* dispatch(command).pipe(Effect.flip)).toMatchObject({
        requiredScope: AuthProvidersManageScope,
      });
    }
    const manager = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.merge(
          handler,
          RpcAuthorization.layer([AuthOrchestrationOperateScope, AuthProvidersManageScope]),
        ),
      ),
    );
    yield* manager[ORCHESTRATION_V2_WS_METHODS.dispatchCommand](message("manager", "/logout"));
    expect(handled).toEqual([
      "hello",
      "attached",
      "attached-edit",
      "kept-attachments-edit",
      "manager",
    ]);
  }).pipe(Effect.scoped),
);

it("keeps webhook delivery logs, which hold request bodies, behind operate scope", () => {
  for (const method of [
    WS_METHODS.scheduledTasksListWebhookDeliveries,
    WS_METHODS.scheduledTasksGetWebhookDelivery,
    WS_METHODS.scheduledTasksRotateWebhookToken,
  ]) {
    expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationOperateScope);
  }
});
