import { resolveProviderProbeTimeoutMs } from "@supaterm/provider-core/server/snapshotProbe";
import { TextGenerationError } from "@supaterm/contracts/git";
import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import { ProviderSetupError } from "@supaterm/contracts/providerSetup";
import type { ServerProviderModel } from "@supaterm/contracts/server";
import { settingsSecretLiteral } from "@supaterm/contracts/settingsSecretValue";
import { OpenCodeSettings } from "../settings.ts";
import * as Cause from "effect/Cause";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProviderLatestVersions from "@supaterm/provider-core/server/ProviderLatestVersions";
import * as ProviderHost from "@supaterm/provider-core/server/ProviderHost";
import type * as IdAllocator from "@supaterm/provider-core/server/IdAllocator";
import type * as McpProviderSessions from "@supaterm/provider-core/server/McpProviderSessions";
import { expandHomePath } from "@supaterm/provider-core/server/pathExpansion";
import { AgentScope } from "@supaterm/shared/AgentScope";
import { isSameOrInsideProjectPath } from "@supaterm/shared/path";
import { compareSemverVersions } from "@supaterm/shared/semver";
import * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";
import type { ProviderTextGeneration } from "@supaterm/provider-core/server/textGeneration";
import type * as TextGenerationOperations from "@supaterm/provider-core/server/textGenerationOperations";
import { ProviderDriverError } from "@supaterm/provider-core/server/errors";
import { openCodeUsageReader, type OpenCodeUsageReaderEnv } from "./usage.ts";
import { withUsageAccess, workspaceUsage } from "@supaterm/provider-core/server/usageLimits";
import { readOpenCodeGoUsageLimits } from "./usageLimits.ts";
import { loadOpenCode2Catalog, loadOpenCode2DirectoryCatalog } from "./openCode2Catalog.ts";
import {
  checkOpenCodeProviderStatus,
  followOpenCode2Scans,
  loadOpenCode2Workspace,
  makeOpenCode2CatalogWatch,
  makeOpenCode2ModelLoader,
  makePendingOpenCodeProvider,
  openCode2CommandsToServerProviderSlashCommands,
  openCode2ProviderModels,
  openCode2SkillsToServerProviderSkills,
  readSettledOpenCode2Catalog,
  withOpenCode2Catalog,
  type OpenCode2Model,
} from "./status.ts";
import { makeManagedServerProvider } from "@supaterm/provider-core/server/managedProvider";
import * as OpenCodeRuntime from "./OpenCodeRuntime.ts";
import {
  isOpenCode1,
  makeOpenCodeRuntimeProbe,
  OPENCODE_1_UNSUPPORTED_MESSAGE,
  probeOpenCodeRuntime,
  probeOpenCodeBinary,
} from "./versionProbe.ts";
import * as OpenCode2Server from "./v2/OpenCode2Server.ts";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@supaterm/provider-core/server/driver";
import { withInstanceIdentity } from "@supaterm/provider-core/server/instanceIdentity";
import { mergeProviderInstanceEnvironment } from "@supaterm/provider-core/server/instanceEnvironment";
import { providerProbeEnvironment } from "@supaterm/provider-core/server/snapshotProbe";
import {
  enrichProviderSnapshotWithVersionAdvisory,
  makeCachedProviderMaintenanceResolution,
  makeManualOnlyProviderMaintenanceCapabilities,
  makePackageManagedProviderMaintenanceResolver,
  normalizeCommandPath,
  resolveProviderMaintenanceCapabilitiesEffect,
} from "@supaterm/provider-core/server/maintenanceResolver";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@supaterm/provider-core/server/snapshotSettings";
import * as HostProcess from "@supaterm/shared/HostProcess";
import {
  loadProviderModule,
  makeLazyProviderAdapter,
  makeLazyProviderTextGeneration,
} from "@supaterm/provider-core/server/lazyAdapter";
import { turnScopedSelectionTransition } from "@supaterm/provider-core/server/selectionTransition";
import { OpenCode2ProviderCapabilities } from "./capabilities.ts";
import * as OpenCode2Client from "./v2/OpenCode2ClientService.ts";
const decodeOpenCodeSettings = Schema.decodeSync(OpenCodeSettings);

const DRIVER_KIND = ProviderDriverKind.make("opencode");

// A loopback server runs on this environment, but can outlive its CLI installation.
// Its reported version may therefore differ from the installed executable after an update.
function isLocalOpenCodeServerUrl(serverUrl: string): boolean {
  const url = URL.parse(serverUrl.trim());
  if (url?.protocol !== "http:" && url?.protocol !== "https:") return false;
  return (
    url.hostname === "localhost" ||
    url.hostname === "[::1]" ||
    /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(url.hostname)
  );
}

function isOpenCodeNativeCommandPath(commandPath: string): boolean {
  const normalized = normalizeCommandPath(commandPath);
  return (
    normalized.endsWith("/.opencode/bin/opencode") ||
    normalized.endsWith("/.opencode/bin/opencode.exe")
  );
}

function openCodeNativeHome(commandPath: string): string | null {
  const slashed = commandPath.replaceAll("\\", "/");
  const match = /\/\.opencode\/bin\/opencode(?:\.exe)?$/i.exec(slashed);
  if (!match) return null;
  return match.index === 0 ? "/" : slashed.slice(0, match.index);
}

export const openCode2Update = makePackageManagedProviderMaintenanceResolver({
  provider: DRIVER_KIND,
  npmPackageName: "@opencode/cli",
  nativeUpdate: {
    // `isOpenCodeNativeCommandPath` is the curl installer's own binary. Name the
    // method so OpenCode does not have to infer it from `process.execPath`, which
    // fails when the binary is launched through a wrapper or shim.
    args: ["upgrade", "--method", "curl"],
    isCommandPath: isOpenCodeNativeCommandPath,
    requiresCommandPath: true,
    // The curl installer writes to `$HOME/.opencode/bin`, so point HOME at the install it replaces.
    env: (context) => {
      const home =
        openCodeNativeHome(context.realCommandPath) ??
        openCodeNativeHome(context.resolvedCommandPath);
      return home ? { HOME: home } : {};
    },
  },
  mise: { tool: "opencode" },
});

// An unread catalog keeps what the registry found before rather than the machine catalog.
function workspaceModelsFor(
  machineModels: ReadonlyArray<ServerProviderModel>,
  cwdModels: Option.Option<ReadonlyArray<ServerProviderModel>>,
) {
  if (Option.isNone(cwdModels)) return { workspaceModelsPending: true };
  return Equal.equals(cwdModels.value, machineModels)
    ? {}
    : { models: cwdModels.value, workspaceModels: cwdModels.value };
}

export type OpenCodeDriverEnv =
  | IdAllocator.IdAllocatorV2
  | McpProviderSessions.McpProviderSessions
  | ProviderHost.ProviderHost
  | ChildProcessSpawner.ChildProcessSpawner
  | Digest.Digest
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | HttpClient.HttpClient
  | ProviderLatestVersions.ProviderLatestVersions
  | OpenCodeRuntime.OpenCodeRuntime
  | Path.Path;

export const OpenCodeDriver: ProviderDriver<
  OpenCodeSettings,
  OpenCodeDriverEnv,
  OpenCodeUsageReaderEnv
> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "OpenCode",
    supportsMultipleInstances: true,
  },
  configSchema: OpenCodeSettings,
  defaultConfig: (): OpenCodeSettings => decodeOpenCodeSettings({}),
  usage: openCodeUsageReader,
  create: Effect.fn("OpencodeDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    usageAccess = Effect.succeed(false),
    config,
  }) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fileSystem = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const openCodeRuntime = yield* OpenCodeRuntime.OpenCodeRuntime;
    const agentScope = yield* AgentScope;
    const httpClient = yield* HttpClient.HttpClient;
    const latestVersions = yield* ProviderLatestVersions.ProviderLatestVersions;
    const digest = yield* Digest.Digest;
    const host = yield* ProviderHost.ProviderHost;
    const processEnv = yield* mergeProviderInstanceEnvironment(environment);
    const homeDirectory = yield* HostProcess.HomeDirectory;
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: DRIVER_KIND,
      instanceId,
    });
    const stampIdentity = withInstanceIdentity({
      instanceId,
      driverKind: DRIVER_KIND,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const effectiveConfig = {
      ...config,
      enabled,
      binaryPath: expandHomePath(config.binaryPath, homeDirectory),
      // The instance registry has already read a referenced password from its secret provider.
      serverPassword: settingsSecretLiteral(config.serverPassword),
    } satisfies OpenCodeSettings;
    const runtimeProbe = yield* makeOpenCodeRuntimeProbe(
      probeOpenCodeRuntime(effectiveConfig, providerProbeEnvironment(processEnv)).pipe(
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, openCodeRuntime),
      ),
    );
    // Only a positively identified 1.x is refused; an unknown version reaches OpenCode 2's own errors.
    const detectsOpenCode1 = runtimeProbe.get.pipe(
      Effect.map(isOpenCode1),
      Effect.orElseSucceed(() => false),
    );
    const noUpdate = makeManualOnlyProviderMaintenanceCapabilities({
      provider: DRIVER_KIND,
      packageName: null,
    });
    // A 1.x install is never updated: 2.x converts the shared database in place, so the move is the user's.
    const maintenanceFor = (probed: typeof runtimeProbe.get) =>
      probed.pipe(
        Effect.option,
        Effect.flatMap((result) =>
          Option.isSome(result) && !isOpenCode1(result.value)
            ? resolveProviderMaintenanceCapabilitiesEffect(openCode2Update, {
                binaryPath: effectiveConfig.binaryPath,
                env: processEnv,
                npmCacheDir: pathService.join(host.paths.providerStatusCacheDir, "npm"),
              })
            : Effect.succeed(noUpdate),
        ),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, pathService),
      );
    const cachedMaintenance = yield* makeCachedProviderMaintenanceResolution(
      maintenanceFor(
        isLocalOpenCodeServerUrl(effectiveConfig.serverUrl)
          ? probeOpenCodeBinary(
              effectiveConfig.binaryPath,
              providerProbeEnvironment(processEnv),
            ).pipe(
              Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, openCodeRuntime),
              Effect.catch(() => runtimeProbe.get),
            )
          : runtimeProbe.get,
      ),
    );
    const resolveMaintenance = (options?: { readonly fresh?: boolean }) =>
      !effectiveConfig.enabled
        ? Effect.succeed(noUpdate)
        : options?.fresh === true
          ? runtimeProbe.refresh.pipe(
              Effect.ignore,
              Effect.andThen(cachedMaintenance({ fresh: true })),
            )
          : cachedMaintenance();
    const openCode2Server = yield* OpenCode2Server.make({
      binaryPath: effectiveConfig.binaryPath,
      serverUrl: effectiveConfig.serverUrl,
      serverPassword: effectiveConfig.serverPassword,
      directory: host.paths.cwd,
      environment: processEnv,
      // Read at spawn, including after idle expiry. A shared server keeps its
      // setting until it exits so a toggle cannot interrupt another thread.
      disableBackgroundCompaction: Effect.gen(function* () {
        const runtime = yield* runtimeProbe.lastSuccess;
        if (Option.isNone(runtime) || compareSemverVersions(runtime.value.version, "2.3.1") < 0) {
          return false;
        }
        return !(yield* host.settings.get).backgroundCompactionEnabled;
      }).pipe(Effect.orElseSucceed(() => true)),
    }).pipe(
      Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, openCodeRuntime),
      Effect.provideService(
        OpenCode2Client.OpenCode2Client,
        yield* OpenCode2Client.makeLazy.pipe(
          Effect.provideService(HttpClient.HttpClient, httpClient),
        ),
      ),
    );
    const openCode2Adapter = yield* makeLazyProviderAdapter({
      instanceId,
      driver: DRIVER_KIND,
      getCapabilities: () => Effect.succeed(OpenCode2ProviderCapabilities),
      planSelectionTransition: () => Effect.succeed(turnScopedSelectionTransition()),
      hasReadSteers: true,
      loadModule: () => import("./v2/adapter.ts"),
      create: ({ make }) =>
        make(instanceId).pipe(
          Effect.provideService(OpenCode2Server.OpenCode2Server, openCode2Server),
        ),
    });
    const orchestrationAdapter: ProviderAdapter.ProviderAdapter["Service"] = {
      ...openCode2Adapter,
      getCapabilities: Effect.fn("OpenCodeDriver.getCapabilities")(function* () {
        const probed = Option.getOrUndefined(yield* runtimeProbe.lastSuccess);
        const capabilities = yield* openCode2Adapter.getCapabilities();
        return {
          ...capabilities,
          turns: {
            ...capabilities.turns,
            supportsNativeGoals:
              capabilities.turns.supportsNativeGoals ??
              (probed !== undefined &&
                !isOpenCode1(probed) &&
                compareSemverVersions(probed.version, "2.2.5") >= 0),
          },
        };
      }),
      // Restart recovery asks this unprompted, so it must not let mise install OpenCode.
      readSteers: (steers) =>
        runtimeProbe.get.pipe(
          Effect.flatMap((probed) =>
            isOpenCode1(probed)
              ? Effect.succeed([])
              : (openCode2Adapter.readSteers?.(steers) ?? Effect.succeed([])),
          ),
          Effect.orElseSucceed(() => []),
        ),
      openSession: (session) =>
        Effect.flatMap(detectsOpenCode1, (unsupported) =>
          unsupported
            ? Effect.fail(
                new ProviderAdapter.ProviderAdapterOpenSessionError({
                  driver: DRIVER_KIND,
                  providerSessionId: session.providerSessionId,
                  cause: new ProviderSetupError({
                    instanceId,
                    operation: "runtime",
                    detail: OPENCODE_1_UNSUPPORTED_MESSAGE,
                  }),
                }),
              )
            : openCode2Adapter.openSession(session),
        ),
    };
    const catalogWatch = yield* makeOpenCode2CatalogWatch(processEnv);
    // An external server may not have the host's cwd; without a location it uses its own default.
    const machineDirectory = (connection: OpenCode2Server.OpenCode2Connection) =>
      connection.external ? undefined : host.paths.cwd;
    const followMachineCatalog = (connection: OpenCode2Server.OpenCode2Connection) =>
      catalogWatch.follow(
        connection.url,
        connection.events,
        loadOpenCode2DirectoryCatalog(connection.client, machineDirectory(connection)),
      );
    // Locations whose scan Supaterm saw end on the current server; a scan is announced only once.
    let scans = { url: "", scanned: new Set<string>() };
    // Skills that appear after a location's scan, such as a new SKILL.md or an MCP server's skills,
    // are announced by another skill.updated.
    const skillRescans = yield* Queue.unbounded<string, Cause.Done>();
    yield* Effect.addFinalizer(() => Queue.end(skillRescans));
    const skillUpdates = new Map<string, number>();
    // Locations Supaterm has listed, by the cwd the registry asked for.
    const listed = new Map<string, string>();
    const driverScope = yield* Effect.scope;
    // A configured server keeps one connection, so a dropped event stream is resubscribed on read.
    let following:
      | { readonly url: string; readonly subscribed: Deferred.Deferred<void> }
      | undefined;
    const followScans = Effect.fn("OpenCodeDriver.followScans")(function* (
      connection: OpenCode2Server.OpenCode2Connection,
    ) {
      if (following?.url === connection.url) return yield* Deferred.await(following.subscribed);
      const current = { url: connection.url, subscribed: yield* Deferred.make<void>() };
      following = current;
      const stopFollowing = Effect.sync(() => {
        if (following === current) following = undefined;
      }).pipe(Effect.andThen(Deferred.succeed(current.subscribed, undefined)));
      // Resubscribing to the same server keeps the scans it already announced.
      if (scans.url !== connection.url) scans = { url: connection.url, scanned: new Set() };
      const { scanned } = scans;
      const noteSkillUpdate = (event: {
        readonly type: string;
        readonly location?: { readonly directory?: string } | undefined;
      }) => {
        const directory = event.location?.directory;
        // The skill.updated that ends a scan is covered by the read that waits for that scan.
        if (
          event.type !== "skill.updated" ||
          directory === undefined ||
          !(scanned.has(directory) || listed.has(directory))
        ) {
          return Effect.void;
        }
        skillUpdates.set(directory, (skillUpdates.get(directory) ?? 0) + 1);
        const cwd = listed.get(directory);
        return cwd === undefined ? Effect.void : Queue.offer(skillRescans, cwd);
      };
      // Subscribe before the caller reads: OpenCode sends no events from before a subscription.
      const scope = yield* Scope.fork(driverScope);
      const release = stopFollowing.pipe(Effect.andThen(Scope.close(scope, Exit.void)));
      const events = yield* connection.events.pipe(
        Effect.provideService(Scope.Scope, scope),
        Effect.option,
        Effect.onInterrupt(() => release),
      );
      if (events._tag === "None") return yield* release;
      yield* Deferred.succeed(current.subscribed, undefined);
      yield* Effect.forkIn(
        followOpenCode2Scans(events.value.pipe(Stream.tap(noteSkillUpdate)), (directory) =>
          Effect.sync(() => scanned.add(directory)),
        ).pipe(Effect.ensuring(release)),
        driverScope,
      );
    });
    // A session or text generation can start the server too, and reads no catalog when it does.
    yield* Stream.runForEach(openCode2Server.connections, (connection) =>
      followScans(connection).pipe(Effect.andThen(followMachineCatalog(connection))),
    ).pipe(Effect.forkScoped);
    const loadOpenCode2Models = yield* makeOpenCode2ModelLoader(
      openCode2Server.withConnection((connection) =>
        followMachineCatalog(connection).pipe(
          Effect.andThen(loadOpenCode2Catalog(connection.client, machineDirectory(connection))),
        ),
      ),
      processEnv,
    );
    const listOpenCode2Workspace = (cwd: string) =>
      openCode2Server.withConnection((connection) =>
        Effect.gen(function* () {
          const { client, events, url } = connection;
          const [, stream] = yield* Effect.all(
            [followScans(connection), events.pipe(Effect.option)],
            {
              concurrency: "unbounded",
            },
          );
          // OpenCode names a location by its resolved path (no trailing slash or `..`).
          const directory = pathService.resolve(cwd);
          const location = { directory };
          if (scans.url !== url) scans = { url, scanned: new Set() };
          const { scanned: seen } = scans;
          const scanned = yield* Deferred.make<void>();
          if (stream._tag === "Some") {
            yield* followOpenCode2Scans(stream.value, (scannedDirectory) =>
              scannedDirectory === directory
                ? Deferred.succeed(scanned, undefined).pipe(Effect.asVoid)
                : Effect.void,
            ).pipe(Effect.forkScoped);
          }
          const wasListed = listed.has(directory);
          let skillUpdatesBeforeRead = 0;
          const workspace = yield* loadOpenCode2Workspace(
            Effect.sync(() => {
              skillUpdatesBeforeRead = skillUpdates.get(directory) ?? 0;
            }).pipe(
              Effect.andThen(
                Effect.all(
                  {
                    skills: client.skill.list({ location }).pipe(Effect.map((list) => list.data)),
                    commands: client.command
                      .list({ location })
                      .pipe(Effect.map((list) => list.data)),
                  },
                  { concurrency: "unbounded" },
                ),
              ),
            ),
            Deferred.await(scanned),
            // Without events no scan can be awaited, so trust the first read as before.
            stream._tag === "None" || seen.has(directory),
            processEnv,
          );
          // A location loaded before Supaterm watched never announces its scan; wait for it only once.
          seen.add(directory);
          listed.set(directory, cwd);
          // The listener rescans a listed location itself; a first read may miss what it announced.
          if (!wasListed && (skillUpdates.get(directory) ?? 0) !== skillUpdatesBeforeRead) {
            yield* Queue.offer(skillRescans, cwd);
          }
          return workspace;
        }).pipe(Effect.scoped),
      );
    const openCode2TextGeneration = yield* makeLazyProviderTextGeneration({
      driver: DRIVER_KIND,
      load: Effect.promise(() => import("./v2/textGeneration.ts")).pipe(
        Effect.flatMap(({ make }) =>
          make().pipe(Effect.provideService(OpenCode2Server.OpenCode2Server, openCode2Server)),
        ),
      ),
    });
    const generateOnOpenCode2 = <A>(
      operation: TextGenerationOperations.Operation,
      generate: Effect.Effect<A, TextGenerationError>,
    ) =>
      Effect.flatMap(detectsOpenCode1, (unsupported) =>
        unsupported
          ? Effect.fail(
              new TextGenerationError({ operation, detail: OPENCODE_1_UNSUPPORTED_MESSAGE }),
            )
          : generate,
      );
    const textGeneration: ProviderTextGeneration = {
      generateCommitMessage: (input) =>
        generateOnOpenCode2(
          "generateCommitMessage",
          openCode2TextGeneration.generateCommitMessage(input),
        ),
      generatePrContent: (input) =>
        generateOnOpenCode2("generatePrContent", openCode2TextGeneration.generatePrContent(input)),
      generateBranchName: (input) =>
        generateOnOpenCode2(
          "generateBranchName",
          openCode2TextGeneration.generateBranchName(input),
        ),
      generateThreadTitle: (input) =>
        generateOnOpenCode2(
          "generateThreadTitle",
          openCode2TextGeneration.generateThreadTitle(input),
        ),
      generateReviewGuide: (input) =>
        generateOnOpenCode2(
          "generateReviewGuide",
          openCode2TextGeneration.generateReviewGuide(input),
        ),
      generateTranscriptionPostProcessing: (input) =>
        generateOnOpenCode2(
          "generateTranscriptionPostProcessing",
          openCode2TextGeneration.generateTranscriptionPostProcessing(input),
        ),
    };

    // Reads OpenCode's auth.json and credential table for the Go key.
    const legacyUsageLimits = withUsageAccess(
      usageAccess,
      readOpenCodeGoUsageLimits({
        enabled: effectiveConfig.enabled,
        serverUrl: effectiveConfig.serverUrl,
        environment: processEnv,
      }),
    ).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, pathService),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.provideService(Digest.Digest, digest),
    );
    let unsupportedUsageVersion: string | undefined;
    const checkUsageLimits = Effect.gen(function* () {
      if (!effectiveConfig.enabled) return undefined;
      const runtime = yield* runtimeProbe.get;
      if (runtime.generation === "v1" || runtime.version === unsupportedUsageVersion)
        return yield* legacyUsageLimits;
      const limits = yield* openCode2Server.withConnection((connection) =>
        connection.usageLimits(machineDirectory(connection)),
      );
      if (limits === undefined) unsupportedUsageVersion = runtime.version;
      if (limits !== undefined && limits.unavailable?.reason !== "unsupported") return limits;
      // Without a Console workspace the server reports nothing, but a local Go key still has usage.
      const legacy = yield* legacyUsageLimits;
      if (limits?.credentialFingerprint && legacy.windows.length)
        workspaceUsage.set(legacy, limits);
      if (limits?.credentialFingerprint && legacy.needsUsageAccess)
        return { ...legacy, credentialFingerprint: limits.credentialFingerprint };
      return limits !== undefined && legacy.unavailable?.reason === "unsupported" ? limits : legacy;
    }).pipe(
      // Each inner stage (version probe, server startup/verify, usage HTTP reads) bounds itself,
      // so cold starts and SUPATERM_OPENCODE_PROBE_TIMEOUT_MS overrides are not cut off at 10s.
      Effect.catch(() =>
        Effect.map(DateTime.now, (now) => ({
          checkedAt: DateTime.formatIso(now),
          windows: [],
          unavailable: {
            reason: "probeFailed" as const,
            message: "OpenCode could not read workspace usage.",
          },
        })),
      ),
    );
    const checkProvider = Effect.all(
      {
        // A configured loopback server reports its running version. Probe the local
        // CLI separately so a completed npm update is not mistaken for a failure
        // while that independently managed server still runs the previous binary.
        installedVersion:
          effectiveConfig.enabled && isLocalOpenCodeServerUrl(effectiveConfig.serverUrl)
            ? probeOpenCodeBinary(
                effectiveConfig.binaryPath,
                providerProbeEnvironment(processEnv),
              ).pipe(
                Effect.map((probed) => probed.version),
                Effect.orElseSucceed(() => undefined),
                Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, openCodeRuntime),
              )
            : Effect.void,
        provider: checkOpenCodeProviderStatus(
          effectiveConfig,
          runtimeProbe.refresh,
          loadOpenCode2Models,
          host.compatibility,
        ).pipe(
          Effect.annotateLogs({ providerInstanceId: instanceId }),
          Effect.annotateSpans({ providerInstanceId: instanceId }),
        ),
        usageLimits: checkUsageLimits,
      },
      { concurrency: "unbounded" },
    ).pipe(
      Effect.map(({ provider, usageLimits, installedVersion }) => ({
        ...provider,
        usageLimits,
        ...(installedVersion === undefined ? {} : { installedVersion }),
      })),
      Effect.map(stampIdentity),
    );
    const serverUrl = effectiveConfig.serverUrl.trim();
    const afterUpdate =
      serverUrl.length > 0
        ? loadProviderModule(() => import("./v2/OpenCode2Service.ts")).pipe(
            Effect.flatMap(({ replaceOutdatedService }) =>
              replaceOutdatedService({
                binaryPath: effectiveConfig.binaryPath,
                serverUrl,
                environment: processEnv,
              }),
            ),
            Effect.ensuring(openCode2Server.forget),
            Effect.mapError(
              (cause) =>
                new ProviderDriverError({
                  driver: DRIVER_KIND,
                  instanceId,
                  detail: "Failed to replace the OpenCode service after an update.",
                  cause,
                }),
            ),
            Effect.provideService(AgentScope, agentScope),
            Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, openCodeRuntime),
            Effect.provideService(FileSystem.FileSystem, fileSystem),
            Effect.provideService(Path.Path, pathService),
          )
        : Effect.void;

    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<OpenCodeSettings>>({
      resolveMaintenance,
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      checkProviderOnSettingsChange: () => false,
      // A failed or still-loading catalog must recover without a manual
      // refresh. Healthy instances need no recurring server starts.
      refreshOnInterval: (snapshot) =>
        snapshot.enabled &&
        snapshot.installed &&
        snapshot.status !== "ready" &&
        snapshot.auth.status === "unknown",
      initialSnapshot: (settings) =>
        makePendingOpenCodeProvider(settings.provider).pipe(Effect.map(stampIdentity)),
      checkProvider,
      checkUsageLimits,
      recoverUsageOnInterval: true,
      // Starts no OpenCode 2 server only to reread limits: they refresh while a session keeps
      // one up, and whenever the Usage page asks.
      refreshUsageOnInterval: Effect.gen(function* () {
        const runtime = yield* runtimeProbe.lastSuccess;
        const server =
          Option.isSome(runtime) &&
          runtime.value.generation === "v2" &&
          runtime.value.version !== unsupportedUsageVersion;
        if (server && !(yield* openCode2Server.isRunning)) return undefined;
        return yield* checkUsageLimits;
      }),
      awaitEnrichmentOnRefresh: true,
      enrichSnapshot: Effect.fn("enrichSnapshot")(function ({
        settings,
        snapshot,
        publishSnapshot,
        signalEnriched,
      }) {
        let enriched = snapshot;
        let catalog: ReadonlyArray<OpenCode2Model> | undefined;
        let advisoryReady = false;
        // Each publication replaces the whole snapshot, so both sources publish their combination.
        const publishing = Semaphore.makeUnsafe(1);
        const publish = publishing.withPermit(
          Effect.suspend(() =>
            publishSnapshot(
              catalog === undefined
                ? enriched
                : withOpenCode2Catalog(enriched, effectiveConfig, catalog),
            ),
          ),
        );
        return Effect.all(
          [
            resolveMaintenance().pipe(
              Effect.flatMap((maintenanceCapabilities) =>
                enrichProviderSnapshotWithVersionAdvisory(snapshot, maintenanceCapabilities, {
                  enableProviderUpdateChecks: settings.enableProviderUpdateChecks,
                }),
              ),
              Effect.provideService(HttpClient.HttpClient, httpClient),
              Effect.provideService(ProviderLatestVersions.ProviderLatestVersions, latestVersions),
              Effect.flatMap((enrichedSnapshot) => {
                enriched = enrichedSnapshot;
                advisoryReady = true;
                return publish;
              }),
              Effect.onExit((exit) =>
                Exit.hasInterrupts(exit)
                  ? Effect.void
                  : Effect.suspend(() => {
                      const shouldPublishCatalog = !advisoryReady && catalog !== undefined;
                      advisoryReady = true;
                      return shouldPublishCatalog
                        ? publish.pipe(Effect.andThen(signalEnriched))
                        : signalEnriched;
                    }),
              ),
            ),
            Stream.runForEach(catalogWatch.changes, (listed) => {
              catalog = listed;
              return advisoryReady ? publish : Effect.void;
            }),
          ],
          { concurrency: "unbounded", discard: true },
        );
      }),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: `Failed to build OpenCode snapshot: ${cause.message ?? String(cause)}`,
            cause,
          }),
      ),
    );

    return {
      skillInstallDirectory: effectiveConfig.serverUrl
        ? undefined
        : pathService.join(
            processEnv.XDG_CONFIG_HOME?.trim() ||
              pathService.join(
                processEnv.HOME || processEnv.USERPROFILE || homeDirectory,
                ".config",
              ),
            "opencode",
            "skills",
          ),
      instanceId,
      driverKind: DRIVER_KIND,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      snapshotForCwd: (cwd) =>
        !effectiveConfig.enabled
          ? snapshot.getSnapshot
          : Effect.flatMap(detectsOpenCode1, (unsupported) =>
              unsupported
                ? snapshot.getSnapshot
                : Effect.all(
                    [
                      snapshot.getSnapshot,
                      // A project's opencode.jsonc can define its own providers.
                      openCode2Server
                        .withConnection(({ client, events, url }) => {
                          const read = loadOpenCode2DirectoryCatalog(client, cwd);
                          return readSettledOpenCode2Catalog(read, processEnv).pipe(
                            Effect.tap((settled) =>
                              catalogWatch.follow(url, events, read, {
                                cwd,
                                ...Option.match(settled, {
                                  onNone: () => ({}),
                                  onSome: (catalog) => ({ settled: catalog }),
                                }),
                              }),
                            ),
                          );
                        })
                        .pipe(
                          Effect.orElseSucceed(() => Option.none<ReadonlyArray<OpenCode2Model>>()),
                          Effect.map(
                            Option.map((catalog) =>
                              openCode2ProviderModels(effectiveConfig, catalog),
                            ),
                          ),
                        ),
                      listOpenCode2Workspace(cwd).pipe(
                        // Leaves room for the reads around the scan wait, which uses the same override.
                        Effect.timeout(
                          2 * resolveProviderProbeTimeoutMs("opencode", 10_000, processEnv),
                        ),
                        Effect.mapError(
                          (cause) =>
                            new ProviderDriverError({
                              driver: DRIVER_KIND,
                              instanceId,
                              detail: `Failed to list OpenCode commands and skills for '${cwd}'`,
                              cause,
                            }),
                        ),
                      ),
                    ],
                    { concurrency: "unbounded" },
                  ).pipe(
                    Effect.map(([machineSnapshot, cwdModels, { skills, commands }]) => ({
                      ...machineSnapshot,
                      ...workspaceModelsFor(machineSnapshot.models, cwdModels),
                      skills: openCode2SkillsToServerProviderSkills(skills),
                      slashCommands: openCode2CommandsToServerProviderSlashCommands(commands),
                      // A finished scan lists at least the built-ins. None means it
                      // timed out, so the registry decides from the provider's health.
                      slashCommandsPending: commands.length > 0 ? false : undefined,
                    })),
                  ),
            ),
      needsWorkspaceModelScan: Effect.fn("OpenCodeDriver.needsWorkspaceModelScan")(function* (
        cwd: string,
      ) {
        const runtime = Option.getOrUndefined(yield* runtimeProbe.lastSuccess);
        if (runtime?.generation !== "v2" || (yield* openCode2Server.isRunning)) return true;

        const machine = host.paths.cwd;
        const exists = (file: string) =>
          fileSystem.exists(file).pipe(Effect.orElseSucceed(() => true));
        // Only OpenCode knows which project ID (and personal overlay) applies to a directory.
        const configDir = OpenCode2Server.configDirectory(pathService, processEnv, homeDirectory);
        if (yield* exists(pathService.resolve(machine, configDir, "project"))) return true;

        // OpenCode reads config up to the filesystem root. Only folders not shared with the
        // machine catalog can change the models, including config unique to the host's cwd.
        for (const [start, other] of [
          [cwd, machine],
          [machine, cwd],
        ] as const) {
          let directory = pathService.resolve(start);
          while (!isSameOrInsideProjectPath(directory, other)) {
            for (const name of ["opencode.json", "opencode.jsonc", ".opencode"]) {
              if (yield* exists(pathService.join(directory, name))) return true;
            }
            const parent = pathService.dirname(directory);
            if (parent === directory) break;
            directory = parent;
          }
        }
        return false;
      }),
      workspaceRescans: Stream.merge(catalogWatch.rescans, Stream.fromQueue(skillRescans)),
      invalidateCaches: openCode2Server.forget,
      // On Windows a running server locks the executable the installer must replace.
      beforeUpdate: openCode2Server.closeIdle,
      afterUpdate,
      orchestrationAdapter,
      textGeneration,
    } satisfies ProviderInstance;
  }),
};
