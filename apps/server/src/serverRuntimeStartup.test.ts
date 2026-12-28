import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ProjectId, CommandId, EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import { GitCommandError } from "@supaterm/contracts/git";
import { ProviderInstanceId, ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type { ServerLifecycleStreamEvent } from "@supaterm/contracts/server";
import type { ServerProvider } from "@supaterm/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import { DEFAULT_SIGNAL_EXPORT } from "@supaterm/shared/observability";
import * as OtelEnvironment from "@supaterm/shared/otelEnvironment";
import * as HttpServer from "effect/http/HttpServer";
import * as NetAddress from "effect/net/NetAddress";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Exit from "effect/Exit";
import * as Ref from "effect/Ref";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as GitVcsDriver from "./vcs/GitVcsDriver.ts";
import * as GitWorkflowService from "./git/GitWorkflowService.ts";
import * as GitManager from "./git/GitManager.ts";
import * as VcsDriverRegistry from "./vcs/VcsDriverRegistry.ts";

import * as BackgroundPolicy from "./background/BackgroundPolicy.ts";
import * as ServerConfig from "./config.ts";
import * as ServerRuntimeStartup from "./serverRuntimeStartup.ts";
import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as ServiceLauncherClient from "./service/serviceLauncherClient.ts";
import { SERVICE_LAUNCHER_PROTOCOL } from "./service/serviceProtocol.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import * as DeviceService from "./device/DeviceService.ts";
import * as DirectEndpoints from "./environment/DirectEndpoints.ts";
import * as Keybindings from "./keybindings.ts";
import * as EffectWorker from "./orchestration-v2/EffectWorker.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "./orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as ProviderRuntimeRecovery from "./orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as ProviderSessionManager from "./orchestration-v2/ProviderSessionManager.ts";
import * as ThreadLaunch from "./orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "./orchestration-v2/ThreadManagementService.ts";
import * as ExternalLauncher from "./process/externalLauncher.ts";
import * as ManagedProjectFolders from "./project/ManagedProjectFolders.ts";
import * as ProjectService from "./project/ProjectService.ts";
import * as ProviderRegistry from "./provider/ProviderRegistry.ts";
import { ServerActivation } from "./serverActivation.ts";
import * as ServerLifecycleEvents from "./serverLifecycleEvents.ts";
import * as ServerSettings from "./serverSettings.ts";

it.effect.each([
  "disabled-codex",
  "disabled-default",
  "launch-failure",
  "project-failure",
  "project-refused",
] as const)("keeps bootstrap launch failures separate from project failures: %s", (scenario) =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("bootstrap-project");
    const instanceId = ProviderInstanceId.make(
      scenario === "disabled-default" ? "custom" : "codex",
    );
    const events: ServerLifecycleStreamEvent[] = [];
    const recovery = {
      terminalizedRuns: 0,
      stoppedSessions: 0,
      closedRequests: 0,
      retiredEffects: 0,
      requeuedEffects: 0,
    };
    const dependencies = Layer.mergeAll(
      NodeCrypto.layer,
      Path.layer,
      Layer.mock(ServerConfig.ServerConfig)({
        ...(yield* ServerConfig.deriveServerPaths("/bootstrap-project", undefined).pipe(
          Effect.provide(Path.layer),
        )),
        baseDir: "/bootstrap-project",
        logLevel: "Error",
        traceMinLevel: "Info",
        traceTimingEnabled: false,
        traceBatchWindowMs: 200,
        traceMaxBytes: 1024,
        traceMaxFiles: 1,
        otlpTracesUrl: undefined,
        otlpMetricsUrl: undefined,
        otlpLogsUrl: undefined,
        otlpTracesExport: DEFAULT_SIGNAL_EXPORT,
        otlpMetricsExport: DEFAULT_SIGNAL_EXPORT,
        otlpLogsExport: DEFAULT_SIGNAL_EXPORT,
        otelEnvironment: OtelEnvironment.none,
        staticDir: undefined,
        devAllowedOrigins: [],
        desktopBootstrapToken: undefined,
        logWebSocketEvents: false,
        tailscaleServeEnabled: false,
        tailscaleServePort: 443,
        mode: "web",
        cwd: "/bootstrap-project",
        host: "localhost",
        port: 3773,
        devUrl: undefined,
        noBrowser: true,
        startupPresentation: "browser",
        autoBootstrapProjectFromCwd: true,
      }),
      Layer.mock(Keybindings.Keybindings)({ start: Effect.void }),
      Layer.mock(ProviderRuntimeRecovery.ProviderRuntimeRecoveryService)({
        recover: Effect.succeed(recovery),
        prepareForShutdown: Effect.void,
        reconcile: () => Effect.succeed(recovery),
      }),
      Layer.mock(Orchestrator.OrchestratorV2)({ recoverDelegatedTasks: Effect.void }),
      Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({ shutdown: Effect.void }),
      Layer.mock(DeviceService.DeviceService)({ stopLocalHelpers: Effect.void }),
      Layer.mock(EffectWorker.OrchestrationEffectWorkerV2)({ runOnce: () => Effect.never }),
      Layer.mock(ServerLifecycleEvents.ServerLifecycleEvents)({
        publish: (event) =>
          Effect.sync(() => {
            const published = { ...event, sequence: events.length + 1 };
            events.push(published);
            return published;
          }),
      }),
      Layer.mock(BackgroundPolicy.BackgroundPolicy)({}),
      Layer.mock(ServerSettings.ServerSettingsService)({
        start: Effect.void,
        getSettings: Effect.succeed({
          ...DEFAULT_SERVER_SETTINGS,
          defaultModelSelection:
            scenario === "disabled-default" ? { instanceId, model: "custom-model" } : null,
          providerInstances: {
            [instanceId]: {
              driver: ProviderDriverKind.make("codex"),
              enabled: false,
              config: {},
            },
          },
        }),
      }),
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getDescriptor: Effect.succeed({
          environmentId: EnvironmentId.make("bootstrap-environment"),
          label: "Test environment",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0-test",
          orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
          capabilities: {},
        }),
      }),
      Layer.mock(ProjectStore.ProjectStoreV2)({}),
      Layer.mock(DirectEndpoints.DirectEndpoints)({ resolve: () => Effect.succeed([]) }),
      Layer.mock(ServerEnvironment.ServerEnvironmentIdentity)({
        getEnvironmentId: Effect.succeed(EnvironmentId.make("bootstrap-environment")),
      }),
      Layer.mock(ProjectService.ProjectService)({
        bootstrap: () =>
          scenario === "project-failure"
            ? Effect.die("project bootstrap failed")
            : scenario === "project-refused"
              ? Effect.fail(
                  new ProjectService.ProjectInvalidError({ projectId, detail: "refused folder" }),
                )
              : Effect.succeed({
                  created: true,
                  project: {
                    id: projectId,
                    title: "Project",
                    workspaceRoot: "/bootstrap-project",
                    repositoryIdentity: null,
                    faviconPath: null,
                    scripts: [],
                    createdAt: "2026-01-01T00:00:00Z",
                    updatedAt: "2026-01-01T00:00:00Z",
                    deletedAt: null,
                    defaultModelSelection:
                      scenario === "disabled-default"
                        ? { instanceId, model: "custom-model" }
                        : null,
                  },
                }),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({}),
      Layer.mock(ProjectionStore.ProjectionStoreV2)({
        findWelcomeThreadId: () => Effect.succeed(null),
      }),
      Layer.mock(ThreadLaunch.ThreadLaunchService)({
        launch: (input) => {
          assert.equal(input.modelSelection.instanceId, instanceId);
          return scenario === "launch-failure"
            ? Effect.fail(
                new ThreadLaunch.ThreadLaunchError({
                  operation: "create-thread",
                  commandId: CommandId.make("bootstrap-command"),
                  projectId,
                  cause: "test launch failure",
                }),
              )
            : Effect.fail(
                new ThreadManagement.ThreadManagementProviderInstanceDisabledError({
                  projectId,
                  instanceId,
                }),
              );
        },
      }),
      Layer.mock(ServiceLauncherClient.ServiceLauncherClient)({
        managed: false,
        isUpdateTrial: false,
        protocol: undefined,
        prepareTrial: () => Effect.undefined,
      }),
      Layer.mock(GitVcsDriver.GitVcsDriver)({}),
      Layer.mock(GitWorkflowService.GitWorkflowService)({}),
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({}),
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(HttpServer.HttpServer)({
        address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 3773),
      }),
    );
    yield* Effect.gen(function* () {
      const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
      yield* startup.markHttpListening;
      const ready = yield* Effect.exit(startup.awaitCommandReady);
      assert.equal(Exit.isSuccess(ready), scenario !== "project-failure");
      const welcome = events.find((event) => event.type === "welcome");
      if (scenario === "project-failure") {
        assert.isUndefined(welcome);
      } else {
        assert.isDefined(welcome);
        if (welcome?.type === "welcome") {
          assert.equal(
            welcome.payload.bootstrapProjectId,
            scenario === "project-refused" ? undefined : projectId,
          );
          assert.isUndefined(welcome.payload.bootstrapThreadId);
          // The web first-run gate needs this to open the Welcome page on a new install.
          assert.equal(
            welcome.payload.bootstrapProjectCreated,
            scenario === "project-refused" ? undefined : true,
          );
        }
      }
    }).pipe(
      Effect.provide(ServerRuntimeStartup.layerWithOptions().pipe(Layer.provide(dependencies))),
      Effect.provideService(ServerActivation, Effect.never),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("starts the bootstrap thread on a visible model when the default is hidden", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-startup-hidden-default-" });
    const instanceId = ProviderInstanceId.make("codex");
    const launched: Array<ThreadLaunch.ThreadLaunchInput["modelSelection"]> = [];
    const dependencies = layerStartupDependencies({
      cwd,
      config: { autoBootstrapProjectFromCwd: true },
      settings: {
        defaultModelSelection: { instanceId, model: "hidden" },
        providerModelPreferences: { [instanceId]: { hiddenModels: ["hidden"], modelOrder: [] } },
      },
      providers: [
        {
          instanceId,
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          installed: true,
          status: "ready",
          version: null,
          auth: { status: "authenticated" },
          checkedAt: "2026-01-01T00:00:00Z",
          models: ["hidden", "shown"].map((slug) => ({
            slug,
            name: slug,
            isCustom: false,
            capabilities: null,
          })),
          slashCommands: [],
          skills: [],
        },
      ],
      launchThread: (input) => {
        launched.push(input.modelSelection);
        return Effect.fail(
          new ThreadManagement.ThreadManagementProviderInstanceDisabledError({
            projectId: input.projectId,
            instanceId,
          }),
        );
      },
    });
    yield* Effect.gen(function* () {
      const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
      yield* startup.markHttpListening;
      yield* startup.awaitCommandReady;
    }).pipe(
      Effect.provide(
        ServerRuntimeStartup.layerWithOptions().pipe(Layer.provideMerge(dependencies)),
      ),
      Effect.provideService(ServerActivation, Effect.never),
    );
    assert.deepEqual(launched, [{ instanceId, model: "shown" }]);
  }),
);

it.effect("queues commands until startup signals readiness", () =>
  Effect.gen(function* () {
    const gate = yield* ServerRuntimeStartup.makeCommandGate;
    const count = yield* Ref.make(0);
    const queued = yield* gate
      .enqueueCommand(Ref.updateAndGet(count, (value) => value + 1))
      .pipe(Effect.forkScoped);

    yield* Effect.yieldNow;
    assert.equal(yield* Ref.get(count), 0);
    yield* gate.signalCommandReady;
    assert.equal(yield* Fiber.join(queued), 1);
  }),
);

it.effect("automatic pull only updates enabled, behind, unblocked default-branch checkouts", () =>
  Effect.gen(function* () {
    const pulled: string[] = [];
    const workingTreeReads: string[] = [];
    const git = Layer.mock(GitVcsDriver.GitVcsDriver)({
      fetchDefaultBranchStatus: (cwd: string) =>
        Effect.succeed(
          cwd === "/feature"
            ? { status: "not-on-default-branch" as const }
            : cwd === "/ahead"
              ? { status: "local-commits" as const }
              : cwd === "/current"
                ? { status: "current" as const }
                : { status: "behind" as const, branch: "main" },
        ),
      // The working-tree scan is the expensive part, so only a behind checkout may pay for it.
      statusDetailsLocal: (cwd: string) =>
        Effect.sync(() => {
          workingTreeReads.push(cwd);
          return {
            isRepo: true,
            branch: cwd === "/switched" ? "feature" : "main",
            isDefaultBranch: cwd !== "/switched",
            hasUpstream: true,
            aheadCount: 0,
            behindCount: 1,
            hasWorkingTreeChanges: cwd === "/dirty",
            workingTree: { files: cwd === "/dirty" ? [{ path: "edited.txt" }] : [] },
          } as never;
        }),
      execute: () => Effect.succeed({ stdout: ":100644 100644 a b M\0edited.txt\0" } as never),
      pullCurrentBranch: (cwd) =>
        Effect.sync(() => {
          pulled.push(cwd);
          return { status: "pulled" as const, refName: "main", upstreamRef: "origin/main" };
        }),
    });
    const workflow = GitWorkflowService.layer.pipe(
      Layer.provide([
        git,
        Layer.mock(GitManager.GitManager)({}),
        Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({
          resolve: ({ cwd }) =>
            Effect.succeed({ repository: { rootPath: cwd } } as VcsDriverRegistry.VcsDriverHandle),
        }),
        FileSystem.layerNoop({ realPath: Effect.succeed }),
      ]),
    );
    const project = (workspaceRoot: string) =>
      ({ id: ProjectId.make(workspaceRoot), workspaceRoot }) as never;
    const overrides = (entries: Record<string, boolean>) => ({
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: Object.fromEntries(
        Object.entries(entries).map(([root, defaultAutoPull]) => [
          ProjectId.make(root),
          { defaultAutoPull },
        ]),
      ),
    });

    yield* ServerRuntimeStartup.autoPullProjects(
      [
        project("/clean"),
        project("/current"),
        project("/dirty"),
        project("/ahead"),
        project("/feature"),
        project("/switched"),
        project("/disabled"),
      ],
      overrides({
        "/clean": true,
        "/current": true,
        "/dirty": true,
        "/ahead": true,
        "/feature": true,
        "/switched": true,
        "/disabled": false,
      }),
    ).pipe(Effect.provide([git, workflow]));

    assert.deepStrictEqual(pulled, ["/clean"]);
    // Roots are checked concurrently, so the read order is not fixed.
    assert.deepStrictEqual(workingTreeReads.toSorted(), ["/clean", "/dirty", "/switched"]);

    pulled.length = 0;
    yield* ServerRuntimeStartup.autoPullProjects(
      [project("/inherited"), project("/opted-out"), project("/dirty")],
      overrides({ "/opted-out": false }),
    ).pipe(Effect.provide([git, workflow]));
    assert.deepStrictEqual(pulled, ["/inherited"]);
  }),
);

const autoPullLayers = (
  fetchDefaultBranchStatus: GitVcsDriver.GitVcsDriver["Service"]["fetchDefaultBranchStatus"],
) =>
  Layer.merge(
    Layer.mock(GitVcsDriver.GitVcsDriver)({ fetchDefaultBranchStatus }),
    Layer.mock(GitWorkflowService.GitWorkflowService)({
      autoPullDefaultBranch: (_cwd, refName) =>
        Effect.succeed({ status: "pulled", refName, upstreamRef: `origin/${refName}` }),
    }),
  );

it.effect("parks automatic pull until activation without delaying command readiness", () =>
  Effect.gen(function* () {
    const activation = yield* Deferred.make<void>();
    const prepared = yield* Deferred.make<void>();
    const commitTrial = yield* Deferred.make<void>();
    const statusCalled = yield* Deferred.make<string>();
    const statusInterrupted = yield* Deferred.make<void>();
    const pairingEndpointsReady = yield* Deferred.make<void>();
    const pairingEndpointsWaiting = yield* Deferred.make<void>();
    const pairingIssued = yield* Deferred.make<void>();
    const cwd = "/auto-pull-project";
    const updatedAt = "2026-01-01T00:00:00.000Z";
    const snapshot = {
      projects: [
        {
          id: ProjectId.make("auto-pull-project"),
          title: "Auto pull project",
          workspaceRoot: cwd,
          repositoryIdentity: null,
          defaultModelSelection: null,
          scripts: [],
          createdAt: updatedAt,
          updatedAt,
          deletedAt: null,
        },
      ],
      updatedAt,
    };
    const recovery = {
      terminalizedRuns: 0,
      stoppedSessions: 0,
      closedRequests: 0,
      retiredEffects: 0,
      requeuedEffects: 0,
    };
    const dependencies: Layer.Layer<
      Layer.Services<ReturnType<typeof ServerRuntimeStartup.layerWithOptions>>
    > = Layer.mergeAll(
      Layer.mock(DirectEndpoints.DirectEndpoints)({ resolve: () => Effect.succeed([]) }),
      Layer.mock(ServerEnvironment.ServerEnvironmentIdentity)({
        getEnvironmentId: Effect.succeed(EnvironmentId.make("auto-pull-environment")),
      }),
      Layer.mock(ServerConfig.ServerConfig)({
        ...(yield* ServerConfig.deriveServerPaths(cwd, undefined).pipe(Effect.provide(Path.layer))),
        baseDir: cwd,
        logLevel: "Error",
        traceMinLevel: "Info",
        traceTimingEnabled: false,
        traceBatchWindowMs: 200,
        traceMaxBytes: 1024,
        traceMaxFiles: 1,
        otlpTracesUrl: undefined,
        otlpMetricsUrl: undefined,
        otlpLogsUrl: undefined,
        otlpTracesExport: DEFAULT_SIGNAL_EXPORT,
        otlpMetricsExport: DEFAULT_SIGNAL_EXPORT,
        otlpLogsExport: DEFAULT_SIGNAL_EXPORT,
        otelEnvironment: OtelEnvironment.none,
        staticDir: undefined,
        devAllowedOrigins: [],
        desktopBootstrapToken: undefined,
        logWebSocketEvents: false,
        tailscaleServeEnabled: false,
        tailscaleServePort: 443,
        mode: "web",
        cwd,
        host: "localhost",
        port: 3773,
        devUrl: undefined,
        noBrowser: true,
        startupPresentation: "browser",
        autoBootstrapProjectFromCwd: false,
      }),
      Layer.mock(Keybindings.Keybindings)({ start: Effect.void }),
      Layer.mock(ProviderRuntimeRecovery.ProviderRuntimeRecoveryService)({
        recover: Effect.succeed(recovery),
        prepareForShutdown: Effect.void,
        reconcile: () => Effect.succeed(recovery),
      }),
      Layer.mock(Orchestrator.OrchestratorV2)({ recoverDelegatedTasks: Effect.void }),
      Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({ shutdown: Effect.void }),
      Layer.mock(DeviceService.DeviceService)({ stopLocalHelpers: Effect.void }),
      Layer.mock(EffectWorker.OrchestrationEffectWorkerV2)({ runOnce: () => Effect.never }),
      Layer.mock(ServerLifecycleEvents.ServerLifecycleEvents)({
        publish: (event) => Effect.succeed({ ...event, sequence: 1 }),
      }),
      Layer.mock(BackgroundPolicy.BackgroundPolicy)({
        snapshot: Effect.succeed({ leases: [] } as never),
      }),
      Layer.mock(ServerSettings.ServerSettingsService)({
        start: Effect.void,
        getSettings: Effect.succeed({ ...DEFAULT_SERVER_SETTINGS, defaultAutoPull: true }),
      }),
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getDescriptor: Effect.succeed({
          environmentId: EnvironmentId.make("auto-pull-environment"),
          label: "Test environment",
          platform: { os: "darwin", arch: "arm64" },
          serverVersion: "0.0.0-test",
          orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
          capabilities: {},
        }),
      }),
      Layer.mock(ProjectionStore.ProjectionStoreV2)({}),
      Layer.mock(ProjectStore.ProjectStoreV2)({
        listShells: () => Effect.succeed(snapshot.projects),
      }),
      Layer.mock(ProjectService.ProjectService)({ snapshot: Effect.succeed(snapshot) }),
      Layer.mock(ThreadManagement.ThreadManagementService)({}),
      Layer.mock(ThreadLaunch.ThreadLaunchService)({}),
      Layer.mock(ServiceLauncherClient.ServiceLauncherClient)({
        managed: true,
        isUpdateTrial: true,
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        prepareTrial: () =>
          Deferred.succeed(prepared, undefined).pipe(
            Effect.andThen(Deferred.await(commitTrial)),
            Effect.as(undefined),
          ),
      }),
      autoPullLayers((root) =>
        Deferred.succeed(statusCalled, root).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Deferred.succeed(statusInterrupted, undefined)),
        ),
      ),
      NodeCrypto.layer,
      Layer.mock(EnvironmentAuth.EnvironmentAuth)({
        issueStartupPairingUrl: () =>
          Deferred.succeed(pairingIssued, undefined).pipe(
            Effect.as("http://localhost/pair#token=test"),
          ),
      }),
      Layer.mock(ExternalLauncher.ExternalLauncher)({}),
      Layer.mock(HttpServer.HttpServer)({
        address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 3773),
      }),
      Path.layer,
    );

    yield* Effect.gen(function* () {
      const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
      yield* startup.markHttpListening;

      yield* Effect.raceFirst(Deferred.await(prepared), Deferred.await(statusCalled));
      expect(yield* Deferred.isDone(activation)).toBe(false);
      expect(yield* Deferred.isDone(statusCalled)).toBe(false);
      expect(yield* Deferred.isDone(prepared)).toBe(true);

      yield* Deferred.succeed(commitTrial, undefined);
      yield* Deferred.await(activation);
      expect(yield* Deferred.await(statusCalled)).toBe(cwd);
      yield* startup.awaitCommandReady;
      yield* Deferred.await(pairingEndpointsWaiting);
      expect(yield* Deferred.isDone(pairingIssued)).toBe(false);
      yield* Deferred.succeed(pairingEndpointsReady, undefined);
      yield* Deferred.await(pairingIssued);
    }).pipe(
      Effect.provide(
        ServerRuntimeStartup.layerWithOptions({
          activate: Deferred.succeed(activation, undefined).pipe(Effect.asVoid),
          awaitAuxiliaryParked: Effect.void,
          awaitPairingEndpoints: Deferred.succeed(pairingEndpointsWaiting, undefined).pipe(
            Effect.andThen(Deferred.await(pairingEndpointsReady)),
            Effect.as(false),
          ),
        }).pipe(Layer.provide(dependencies)),
      ),
      Effect.provideService(ServerActivation, Deferred.await(activation)),
    );
    expect(yield* Deferred.isDone(statusInterrupted)).toBe(true);
  }),
);

it.effect("automatic pull backs off failing and quiet checkouts and paces slow ones", () =>
  Effect.gen(function* () {
    const attempts: string[] = [];
    let failing = true;
    let behind = true;
    let scanDuration = Duration.seconds(20);
    const git = autoPullLayers((cwd) =>
      Effect.gen(function* () {
        attempts.push(cwd);
        if (cwd === "/slow") yield* TestClock.adjust(scanDuration);
        if (cwd === "/failing" && failing)
          return yield* new GitCommandError({
            operation: "status",
            command: "git",
            cwd,
            detail: "Git command timed out.",
          });
        return behind
          ? { status: "behind" as const, branch: "main" }
          : { status: "current" as const };
      }),
    );
    const pacing: ServerRuntimeStartup.AutoPullPacing = {
      interval: Duration.seconds(30),
      roots: new Map(),
    };
    const passAfter = Effect.fn("passAfter")(function* (seconds: number, roots: string[]) {
      attempts.length = 0;
      yield* TestClock.adjust(Duration.seconds(seconds));
      yield* ServerRuntimeStartup.autoPullProjects(
        roots.map((workspaceRoot) => ({ id: ProjectId.make(workspaceRoot), workspaceRoot })),
        { ...DEFAULT_SERVER_SETTINGS, defaultAutoPull: true },
        pacing,
      ).pipe(Effect.provide(git));
      return attempts.toSorted();
    });

    const roots = ["/failing", "/fast"];
    expect(yield* passAfter(0, roots)).toEqual(roots);
    expect(yield* passAfter(30, roots)).toEqual(roots);
    expect(yield* passAfter(30, roots)).toEqual(["/fast"]);
    expect(yield* passAfter(30, roots)).toEqual(roots);
    expect(yield* passAfter(60, roots)).toEqual(["/fast"]);
    failing = false;
    expect(yield* passAfter(60, roots)).toEqual(roots);
    expect(yield* passAfter(30, roots)).toEqual(roots);

    expect(yield* passAfter(0, ["/slow"])).toEqual(["/slow"]);
    scanDuration = Duration.zero;
    expect(yield* passAfter(30, ["/slow"])).toEqual([]);
    expect(yield* passAfter(30, ["/slow"])).toEqual([]);
    expect(yield* passAfter(30, ["/slow"])).toEqual(["/slow"]);
    expect(yield* passAfter(30, ["/slow"])).toEqual(["/slow"]);

    // Each check that finds nothing doubles the wait, up to five minutes, and a pull ends it.
    behind = false;
    expect(yield* passAfter(30, ["/fast"])).toEqual(["/fast"]);
    expect(yield* passAfter(30, ["/fast"])).toEqual([]);
    expect(yield* passAfter(30, ["/fast"])).toEqual(["/fast"]);
    expect(yield* passAfter(120, ["/fast"])).toEqual(["/fast"]);
    expect(yield* passAfter(240, ["/fast"])).toEqual(["/fast"]);
    expect(yield* passAfter(270, ["/fast"])).toEqual([]);
    behind = true;
    expect(yield* passAfter(30, ["/fast"])).toEqual(["/fast"]);
    expect(yield* passAfter(30, ["/fast"])).toEqual(["/fast"]);
  }),
);

it.effect("automatic pull backs off a project folder that is gone or not a repository", () =>
  Effect.gen(function* () {
    const attempts: string[] = [];
    // What the Git driver returns when the project folder was deleted: a success, not a failure.
    const git = autoPullLayers((cwd) =>
      Effect.sync(() => {
        attempts.push(cwd);
        return { status: "not-a-repository" as const };
      }),
    );
    const pacing: ServerRuntimeStartup.AutoPullPacing = {
      interval: Duration.seconds(30),
      roots: new Map(),
    };
    const pass = ServerRuntimeStartup.autoPullProjects(
      [{ id: ProjectId.make("/gone"), workspaceRoot: "/gone" }],
      { ...DEFAULT_SERVER_SETTINGS, defaultAutoPull: true },
      pacing,
    ).pipe(Effect.provide(git));

    yield* pass;
    for (let i = 0; i < 5; i++) {
      yield* TestClock.adjust(Duration.seconds(30));
      yield* pass;
    }
    // Six passes over three minutes: a missing folder must not spawn Git on every one of them.
    assert.isBelow(attempts.length, 6);
  }),
);
