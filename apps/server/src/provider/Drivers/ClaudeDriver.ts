import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import { ClaudeSettings } from "@supaterm/contracts/settings";
import * as Cache from "effect/Cache";
import type * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import {
  applyUsageLimitsUpdate,
  makeUnavailableUsageLimits,
  usageCredentialKeys,
} from "@supaterm/provider-core/server/usageLimits";

import { makeClaudeTextGeneration } from "../../textGeneration/ClaudeTextGeneration.ts";
import * as ProviderLatestVersions from "@supaterm/provider-core/server/ProviderLatestVersions";
import * as ProviderHost from "@supaterm/provider-core/server/ProviderHost";
import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { expandHomePath } from "@supaterm/provider-core/server/pathExpansion";
import * as ProviderEventLoggers from "@supaterm/provider-core/server/ProviderEventLoggers";
import { makeLazyProviderAdapter } from "@supaterm/provider-core/server/lazyAdapter";
import { turnScopedSelectionTransition } from "@supaterm/provider-core/server/selectionTransition";
import {
  ClaudeAgentSdkQueryRunnerError,
  ClaudeProviderCapabilities,
  type ClaudeAdapterDriverEnv,
} from "../../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import { ProviderDriverError } from "../Errors.ts";
import { claudeUsageReader } from "./claudeUsage.ts";
import { makeClaudeScopedLimitNames, recordClaudeUsageResponse } from "../claudeUsageLimits.ts";
import * as ClaudeResetCredits from "../claudeResetCredits.ts";
import * as ResetCreditCoordinator from "../resetCreditCoordinator.ts";
import {
  checkClaudeProviderStatus,
  makeClaudeCapabilitiesCache,
  makePendingClaudeProvider,
  probeClaudeCapabilities,
  readClaudeLaunchArgProbeSettings,
  probeClaudeWorkspaceSnapshot,
  type ClaudeCapabilitiesProbe,
  usesOauthToken,
} from "../ClaudeProvider.ts";
import { makeManagedServerProvider } from "@supaterm/provider-core/server/managedProvider";
import type { ServerProviderDraft } from "@supaterm/provider-core/server/snapshotProbe";
import * as ModelCatalog from "@supaterm/provider-core/server/ModelCatalog";
import {
  resolveClaudeModelCatalog,
  scopeClaudeUpgradeMessageToChannel,
} from "../ClaudeModelCatalog.ts";
import { filterClaudeFastModeModels, makeClaudeFastModeAvailability } from "../ClaudeFastMode.ts";
import {
  makeClaudeCodeModelRoutes,
  resolveClaudeModelSettingsKey,
} from "../ClaudeCodeModelRoutes.ts";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@supaterm/provider-core/server/driver";
import { withInstanceIdentity } from "@supaterm/provider-core/server/instanceIdentity";
import { enrichProviderSnapshotWithVersionAdvisory } from "@supaterm/provider-core/server/maintenanceResolver";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@supaterm/provider-core/server/snapshotSettings";
import {
  makeClaudeCapabilitiesCacheKey,
  makeClaudeContinuationGroupKey,
  makeClaudeCredentialKey,
  makeClaudeEnvironment,
  mergeClaudeProcessEnvironment,
  readClaudeProjectOAuthToken,
  resolveClaudeHomePath,
} from "./ClaudeHome.ts";
import { makeClaudeAuth } from "../ClaudeAuth.ts";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { makeClaudeMaintenanceResolution } from "./ClaudeMaintenance.ts";
import {
  claudeLaunchArgSettingsScope,
  claudeSettingSources,
  readClaudeLaunchArgSettings,
  readClaudeSettingsEnv,
  readClaudeUserSettings,
} from "./ClaudeSkills.ts";

const decodeClaudeSettings = Schema.decodeSync(ClaudeSettings);

const DRIVER_KIND = ProviderDriverKind.make("claudeAgent");

export type ClaudeDriverEnv =
  | ClaudeAdapterDriverEnv
  | ProviderHost.ProviderHost
  | ChildProcessSpawner.ChildProcessSpawner
  | ResetCreditCoordinator.ResetCreditCoordinator
  | Digest.Digest
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | HttpClient.HttpClient
  | ProviderLatestVersions.ProviderLatestVersions
  | ModelCatalog.ModelCatalog
  | Path.Path
  | ProviderEventLoggers.ProviderEventLoggers
  | ServerConfig.ServerConfig;

export const ClaudeDriver: ProviderDriver<ClaudeSettings, ClaudeDriverEnv, Path.Path> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "Claude",
    supportsMultipleInstances: true,
  },
  configSchema: ClaudeSettings,
  defaultConfig: (): ClaudeSettings => decodeClaudeSettings({}),
  usage: claudeUsageReader,
  create: Effect.fn("ClaudeDriver.create")(function* ({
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
    const path = yield* Path.Path;
    const host = yield* ProviderHost.ProviderHost;
    // The server cwd is $HOME in packaged desktop builds, and `claude`
    // wrappers that scope themselves to their cwd refuse to run there.
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const httpClient = yield* HttpClient.HttpClient;
    const latestVersions = yield* ProviderLatestVersions.ProviderLatestVersions;
    const resetCreditCoordinator = yield* ResetCreditCoordinator.ResetCreditCoordinator;
    const catalogService = yield* ModelCatalog.ModelCatalog;
    const modelCatalog = catalogService
      .current(DRIVER_KIND)
      .pipe(Effect.map(resolveClaudeModelCatalog));
    const processEnv = yield* mergeClaudeProcessEnvironment(
      { ...config, enabled },
      environment,
      process.env,
    );
    const fallbackContinuationIdentity = defaultProviderContinuationIdentity({
      driverKind: DRIVER_KIND,
      instanceId,
    });
    const homeDirectory = yield* HostProcess.HomeDirectory;
    const effectiveConfig = {
      ...config,
      enabled,
      binaryPath: expandHomePath(config.binaryPath, homeDirectory),
    } satisfies ClaudeSettings;
    const resolveMaintenance = yield* makeClaudeMaintenanceResolution({
      binaryPath: effectiveConfig.binaryPath,
      env: processEnv,
      npmCacheDir: path.join(host.paths.providerStatusCacheDir, "npm"),
    }).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );
    const continuationGroupKey = yield* makeClaudeContinuationGroupKey(effectiveConfig, processEnv);
    const credentialKey = yield* makeClaudeCredentialKey(effectiveConfig, processEnv);
    const configDir = yield* resolveClaudeHomePath(effectiveConfig, processEnv);
    const platform = yield* HostProcess.Platform;
    const savedLoginKey = platform === "darwin" ? configDir : credentialKey;
    const accountConfigPath = yield* ClaudeResetCredits.claudeAccountConfigPath(
      effectiveConfig.homePath.trim() || processEnv.CLAUDE_CONFIG_DIR?.trim()
        ? configDir
        : undefined,
    );
    const stampInstanceIdentity = withInstanceIdentity({
      instanceId,
      driverKind: DRIVER_KIND,
      displayName,
      accentColor,
      continuationGroupKey,
    });
    // The vendor install script puts `claude` where the default binary path finds it.
    const canInstall = ["", "claude"].includes(config.binaryPath.trim());
    const stampIdentity = (provider: Parameters<typeof stampInstanceIdentity>[0]) => ({
      ...stampInstanceIdentity(provider),
      setup: { canAuthenticate: true, canInstall },
    });

    const scopedLimitNames = yield* makeClaudeScopedLimitNames;
    const cliEnvironment = yield* makeClaudeEnvironment(effectiveConfig, processEnv);
    const fastMode = yield* makeClaudeFastModeAvailability({
      accountConfigPath,
      settingsPath: path.join(configDir, "settings.json"),
      environment: cliEnvironment,
    });
    const filterFastMode = (provider: ServerProviderDraft) =>
      fastMode.refresh.pipe(
        Effect.map((blocked) => ({
          ...provider,
          models: filterClaudeFastModeModels(provider.models, blocked),
        })),
      );
    const serverSettings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    // The SDK's user source is the host's home, not a custom one; same rule as the adapter.
    const customHome =
      effectiveConfig.homePath.trim().length > 0 ||
      processEnv.CLAUDE_CONFIG_DIR !== (yield* HostProcess.Environment).CLAUDE_CONFIG_DIR;
    // Only a successful probe records routes, so a failed one never sends turns back to slugs
    // the backend rejects.
    const modelRoutes = yield* makeClaudeCodeModelRoutes(
      (cwd) =>
        resolveClaudeModelSettingsKey(
          customHome ? ["project", "local"] : ["user", "project", "local"],
          cwd,
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        ),
      stateDir,
    );
    // Retain reports until the registry subscribes; end its listener on teardown.
    const workspaceRescans = yield* Queue.unbounded<string, Cause.Done>();
    yield* Effect.addFinalizer(() => Queue.end(workspaceRescans));
    const orchestrationAdapter = yield* makeLazyProviderAdapter({
      instanceId,
      driver: DRIVER_KIND,
      hasNeedsOwnTurn: true,
      hasReadSteers: true,
      // A restart drops the state of stdio MCP servers, and can miss the prompt cache behind a
      // gateway. A running Claude follows external logins itself, so nothing invalidates it.
      viewedIdlePolicy: () => ({ timeoutMs: 8 * 60 * 1000, invalidated: Effect.never }),
      getCapabilities: () => Effect.succeed(ClaudeProviderCapabilities),
      planSelectionTransition: () => Effect.succeed(turnScopedSelectionTransition()),
      loadModule: () => import("../../orchestration-v2/Adapters/ClaudeAdapter.ts"),
      create: ({ createClaudeAdapter }) =>
        createClaudeAdapter(
          {
            instanceId,
            displayName,
            accentColor,
            environment,
            enabled,
            config,
          },
          {
            scopedLimitNames,
            // Untraced: each live usage tick already runs inside the query's message handler.
            onUsageLimits: Effect.fnUntraced(function* (update, cwd, isCurrent) {
              const key = cwd ? yield* workspaceTokenKey(cwd) : undefined;
              if (!(yield* isCurrent(key))) return;
              if (key) {
                const scoped = yield* Cache.get(workspaceLimits, key);
                yield* Ref.update(scoped, (previous) =>
                  applyUsageLimitsUpdate({ previous, update, checkedAt: update.checkedAt }),
                );
                return;
              }
              const current = yield* snapshot.getSnapshot;
              if (!(yield* isCurrent(usageCredentialKeys.get(current.auth) ?? null))) return;
              yield* snapshot.applyUsageLimits(update);
            }),
            captureUsageLogin: (launchToken) =>
              tokenHash(
                launchToken === undefined ? undefined : { CLAUDE_CODE_OAUTH_TOKEN: launchToken },
              ).pipe(
                Effect.map(
                  (launched) => (key?: string | null) =>
                    key === undefined
                      ? readOauthTokenHash.pipe(Effect.map((current) => launched === current))
                      : Effect.succeed(
                          launched
                            ? key === `token:${launched}`
                            : key === null || key === savedLoginKey,
                        ),
                ),
              ),
            fastModeBlocked: fastMode.isBlocked,
            promptSuggestionsEnabled: Option.match(serverSettings, {
              onNone: () => Effect.succeed(false),
              onSome: (settings) =>
                settings.getSettings.pipe(
                  Effect.map((current) => current.promptSuggestionsEnabled),
                  Effect.orElseSucceed(() => false),
                ),
            }),
            onSessionInit: (cwd) => Queue.offer(workspaceRescans, cwd).pipe(Effect.asVoid),
            modelCatalog,
            routeModelCatalog: modelRoutes.route,
          },
        ),
    });
    const textGeneration = yield* makeClaudeTextGeneration(
      effectiveConfig,
      processEnv,
      modelCatalog,
      fastMode.isBlocked,
      modelRoutes.route,
    );

    const digest = yield* Digest.Digest;
    // Untraced: readClaudeSettingsEnv already traces the lookup. Keep credentials out of spans.
    const tokenHash = Effect.fnUntraced(
      function* (launchArgEnv: unknown) {
        const settingsEnv = yield* readClaudeSettingsEnv(
          effectiveConfig,
          undefined,
          processEnv,
          launchArgEnv,
        );
        const settingsToken = settingsEnv.CLAUDE_CODE_OAUTH_TOKEN;
        const token = (
          typeof settingsToken === "string" ? settingsToken : processEnv.CLAUDE_CODE_OAUTH_TOKEN
        )?.trim();
        return token
          ? yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(token))
          : undefined;
      },
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    // Claude Code lets a token in its settings replace the process one, and the settings can change
    // while the server runs. Compare the query's launch token with the current settings on a report.
    const settingsScope = yield* claudeLaunchArgSettingsScope(effectiveConfig);
    const settingSources = claudeSettingSources(effectiveConfig.launchArgs);
    const launchSettings = (cwd: string | null) =>
      readClaudeLaunchArgSettings({
        settings: effectiveConfig,
        cwd,
        fileSystem,
        path,
      }).pipe(Effect.orElseSucceed(() => undefined));
    const readOauthTokenHash = Effect.gen(function* () {
      if (!effectiveConfig.enabled) return undefined;
      const settings = settingsScope === "instance" ? yield* launchSettings(null) : undefined;
      return yield* tokenHash(settings?.env);
    });
    const workspaceTokenKey = Effect.fn("ClaudeDriver.workspaceTokenKey")(function* (cwd: string) {
      if (!effectiveConfig.enabled) return undefined;
      const settings = settingsScope ? yield* launchSettings(cwd) : undefined;
      const launchToken = settings?.env?.CLAUDE_CODE_OAUTH_TOKEN;
      if (typeof launchToken === "string" && settingsScope === "instance") return undefined;
      const token =
        typeof launchToken === "string"
          ? launchToken
          : yield* readClaudeProjectOAuthToken(cwd, fileSystem, path, settingSources);
      if (token === undefined) return undefined;
      const hash = yield* tokenHash({ CLAUDE_CODE_OAUTH_TOKEN: token });
      if (hash) return `token:${hash}`;
      // An empty override clears the instance token. Keep the saved login's reports off that token.
      return (yield* readOauthTokenHash) ? savedLoginKey : undefined;
    });
    // A project token's streamed windows cannot be published as the machine login's limits.
    const workspaceLimits = yield* Cache.make({
      capacity: 64,
      lookup: (_key: string) => Ref.make<ServerProvider["usageLimits"]>(undefined),
    });
    const workspaceUsage = Effect.fn("ClaudeDriver.workspaceUsage")(function* (cwd: string) {
      const key = yield* workspaceTokenKey(cwd);
      if (!key) return undefined;
      return { key, usageLimits: yield* Ref.get(yield* Cache.get(workspaceLimits, key)) };
    });
    // The probe must use the same launch settings as the credential recorded on its result.
    const readProbeCredential = Effect.gen(function* () {
      if (!effectiveConfig.enabled) return { key: undefined, launch: undefined };
      const launch = yield* readClaudeLaunchArgProbeSettings(effectiveConfig, stateDir);
      const hash = yield* tokenHash(launch.authEnv);
      return { key: hash ? `token:${hash}` : undefined, launch };
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    let credential = yield* readProbeCredential;
    const stampCredential = (provider: ServerProvider) => {
      if (credential.key) usageCredentialKeys.set(provider.auth, credential.key);
      return provider;
    };
    // The organization ID comes from Claude's sign-in file, which Supaterm reads only with usage access.
    // A token overrides that sign-in, so the file's organization is not the token's.
    const readOrganizationId = Effect.fnUntraced(function* (
      capabilities: Pick<ClaudeCapabilitiesProbe, "tokenSource">,
    ) {
      if (!(yield* usageAccess) || usesOauthToken(capabilities)) return undefined;
      return yield* ClaudeResetCredits.readClaudeOrganizationId(accountConfigPath);
    });
    const capabilitiesCacheKey = yield* makeClaudeCapabilitiesCacheKey(
      effectiveConfig,
      stateDir,
      processEnv,
    );
    const capabilitiesProbeCache = yield* makeClaudeCapabilitiesCache({
      key: capabilitiesCacheKey,
      validateFallback: (capabilities) =>
        readOrganizationId(capabilities).pipe(
          Effect.map((workspaceId) => workspaceId === capabilities.workspaceId),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        ),
      lookup: () =>
        probeClaudeCapabilities(
          effectiveConfig,
          processEnv,
          stateDir,
          true,
          credential.launch,
        ).pipe(
          Effect.flatMap((capabilities) =>
            readOrganizationId(capabilities).pipe(
              Effect.map((workspaceId) =>
                workspaceId ? { ...capabilities, workspaceId } : capabilities,
              ),
            ),
          ),
          Effect.tap((capabilities) => modelRoutes.record(capabilities.models ?? [])),
          Effect.ensuring(modelRoutes.settle),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        ),
    });
    // A probe holds the organization ID only if access was allowed, so a changed answer probes again.
    const capabilitiesUsageAccess = yield* Ref.make<boolean | undefined>(undefined);
    const resolveCapabilities = usageAccess.pipe(
      Effect.flatMap((allowed) =>
        Ref.getAndSet(capabilitiesUsageAccess, allowed).pipe(
          Effect.flatMap((previous) =>
            previous !== undefined && previous !== allowed
              ? capabilitiesProbeCache.invalidate
              : Effect.void,
          ),
        ),
      ),
      Effect.andThen(capabilitiesProbeCache.get),
    );

    const checkProvider = readProbeCredential.pipe(
      Effect.tap(
        Effect.fnUntraced(function* (next) {
          if (next.key !== credential.key) {
            yield* capabilitiesProbeCache.reset;
          }
          credential = next;
        }),
      ),
      Effect.andThen(catalogService.refreshInBackground),
      Effect.andThen(
        modelCatalog.pipe(
          Effect.flatMap((catalog) =>
            checkClaudeProviderStatus(
              effectiveConfig,
              () =>
                resolveCapabilities.pipe(
                  Effect.tap((probe) => fastMode.update(probe.fastModeDisabledReason)),
                ),
              processEnv,
              stateDir,
              catalog,
              scopedLimitNames,
              // Reset credits need Claude's sign-in token, which Supaterm reads only with usage access.
              (version) =>
                usageAccess.pipe(
                  Effect.flatMap((allowed) =>
                    allowed
                      ? ClaudeResetCredits.readClaudeResetCredits(configDir, version)
                      : Effect.undefined,
                  ),
                  Effect.provideService(HttpClient.HttpClient, httpClient),
                  Effect.provideService(FileSystem.FileSystem, fileSystem),
                  Effect.provideService(Path.Path, path),
                ),
            ),
          ),
          Effect.tap((provider) =>
            provider.auth.status === "unauthenticated"
              ? capabilitiesProbeCache.invalidate
              : Effect.void,
          ),
          Effect.flatMap(filterFastMode),
          Effect.map(stampIdentity),
          Effect.map(stampCredential),
        ),
      ),
      // Disabled checks never reach the probe; failed version checks and interruption stop it early.
      Effect.ensuring(modelRoutes.settle),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );

    let currentProvider: ProviderInstance["snapshot"] | undefined;
    const checkUsageLimits = Effect.gen(function* () {
      if (!effectiveConfig.enabled || !currentProvider) return undefined;
      const current = yield* currentProvider.getSnapshot;
      const reading = yield* readProbeCredential;
      if (reading.key !== usageCredentialKeys.get(current.auth)) {
        // A usage-only merge would retain the previous login and its reset credits.
        yield* currentProvider.refresh;
        return undefined;
      }
      const version = current.version ?? undefined;
      const checkedAt = DateTime.formatIso(yield* DateTime.now);
      const probed = yield* probeClaudeCapabilities(
        effectiveConfig,
        processEnv,
        stateDir,
        "usageOnly",
        reading.launch,
      ).pipe(Effect.result);
      if (probed._tag === "Failure") {
        return makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed" });
      }
      const capabilities = probed.success;
      const usesSavedOAuth =
        Boolean(capabilities.subscriptionType) &&
        !capabilities.apiKeySource &&
        !processEnv.CLAUDE_CODE_OAUTH_TOKEN?.trim() &&
        !usesOauthToken(capabilities);
      const workspaceId = usesSavedOAuth ? yield* readOrganizationId(capabilities) : undefined;
      const auth =
        capabilities.email || workspaceId
          ? {
              ...(capabilities.email ? { email: capabilities.email } : {}),
              ...(workspaceId ? { workspaceId } : {}),
            }
          : undefined;
      const switchedAccount =
        (capabilities.email !== undefined &&
          current.auth.email !== undefined &&
          capabilities.email.toLowerCase() !== current.auth.email.toLowerCase()) ||
        (workspaceId !== undefined &&
          current.auth.workspaceId !== undefined &&
          workspaceId !== current.auth.workspaceId);
      if (switchedAccount) {
        yield* capabilitiesProbeCache.invalidate;
      }
      if (!capabilities.usage) {
        return {
          usageLimits: makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed" }),
          ...(auth ? { auth } : {}),
        };
      }
      const usageLimits = yield* recordClaudeUsageResponse(scopedLimitNames, {
        response: capabilities.usage,
        checkedAt: capabilities.usageCheckedAt ?? checkedAt,
      });
      // Reset credits need Claude's sign-in token, which Supaterm reads only with usage access.
      const resetCredits =
        usesSavedOAuth && !usageLimits.unavailable && version && (yield* usageAccess)
          ? yield* ClaudeResetCredits.readClaudeResetCredits(configDir, version)
          : undefined;
      return {
        usageLimits: resetCredits ? { ...usageLimits, resetCredits } : usageLimits,
        ...(auth ? { auth } : {}),
      };
    }).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );

    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<ClaudeSettings>>({
      resolveMaintenance,
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: (settings) =>
        modelCatalog.pipe(
          Effect.flatMap((catalog) => makePendingClaudeProvider(settings.provider, catalog)),
          Effect.flatMap(filterFastMode),
          Effect.map(stampIdentity),
          Effect.map(stampCredential),
        ),
      checkProvider,
      checkUsageLimits,
      invalidateUsageCache: capabilitiesProbeCache.invalidate,
      awaitEnrichmentOnRefresh: true,
      // Counted from creation, the first check would land before the startup usage reading expires.
      delayFirstInterval: true,
      enrichSnapshot: ({ settings, snapshot, publishSnapshot }) =>
        resolveMaintenance().pipe(
          Effect.flatMap((maintenanceCapabilities) =>
            enrichProviderSnapshotWithVersionAdvisory(snapshot, maintenanceCapabilities, {
              enableProviderUpdateChecks: settings.enableProviderUpdateChecks,
            }),
          ),
          Effect.zipWith(modelCatalog, (enrichedSnapshot, catalog) =>
            scopeClaudeUpgradeMessageToChannel(catalog, enrichedSnapshot),
          ),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.provideService(ProviderLatestVersions.ProviderLatestVersions, latestVersions),
          Effect.flatMap((enrichedSnapshot) => publishSnapshot(enrichedSnapshot)),
        ),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: `Failed to build Claude snapshot: ${cause.message ?? String(cause)}`,
            cause,
          }),
      ),
    );
    currentProvider = snapshot;

    const auth = yield* makeClaudeAuth({
      instanceId,
      credentialKey,
      binaryPath: effectiveConfig.binaryPath,
      environment: cliEnvironment,
      onChanged: capabilitiesProbeCache.invalidate.pipe(
        Effect.andThen(snapshot.refresh),
        Effect.ignore,
      ),
    });

    // Same rules as Codex: serialised on the config directory that holds the
    // login, one request id kept until Claude answers (a cooldown or rate
    // limit is an answer), then a re-probe.
    const consumeResetCredit: NonNullable<ProviderInstance["consumeResetCredit"]> = Effect.fn(
      "ClaudeDriver.consumeResetCredit",
    )(
      function* (creditId) {
        const current = yield* snapshot.getSnapshot;
        if (yield* readOauthTokenHash) return "noCredit" as const;
        const credits = current.usageLimits?.resetCredits;
        const grantId =
          creditId === undefined
            ? credits?.nextCreditId
            : credits?.options?.some((option) => option.creditId === creditId)
              ? creditId
              : undefined;
        if (!grantId || !current.version) return "noCredit" as const;
        const version = current.version;
        return yield* resetCreditCoordinator.redeem(
          configDir,
          (requestId) =>
            ClaudeResetCredits.consumeClaudeResetCredit({
              configDir,
              accountConfigPath,
              version,
              grantId,
              requestId,
            }),
          ClaudeResetCredits.isSettledClaudeResetCreditFailure,
        );
      },
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail:
              cause._tag === "ClaudeResetCreditError"
                ? cause.message
                : "Claude could not redeem the reset.",
            cause,
          }),
      ),
      Effect.tap((outcome) =>
        ResetCreditCoordinator.refreshAfterRedemption({
          outcome,
          getSnapshot: snapshot.getSnapshot,
          refresh: capabilitiesProbeCache.invalidate.pipe(Effect.andThen(snapshot.refresh)),
        }).pipe(
          Effect.filterOrFail(
            (confirmed) => confirmed,
            () =>
              new ProviderDriverError({
                driver: DRIVER_KIND,
                instanceId,
                detail:
                  "The reset was applied, but Claude could not confirm the new limits. Refresh to check.",
              }),
          ),
        ),
      ),
    );

    return {
      skillInstallDirectory: path.join(configDir, "skills"),
      instanceId,
      driverKind: DRIVER_KIND,
      continuationIdentity: {
        ...fallbackContinuationIdentity,
        continuationKey: continuationGroupKey,
      },
      // Claude Code prefers a token to the directory's login, so its limits belong to the token.
      // macOS keys logins by the literal config directory, even across symlinks.
      usageLimitKeyForCwd: workspaceUsage,
      usageLimitKey: readOauthTokenHash.pipe(
        Effect.map((hash) =>
          hash
            ? { key: `token:${hash}`, isCredential: true }
            : platform === "darwin"
              ? { key: configDir }
              : undefined,
        ),
      ),
      displayName,
      accentColor,
      enabled,
      snapshot,
      httpQuotaToken: (endpoint) =>
        readClaudeUserSettings(effectiveConfig, undefined, processEnv).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
          Effect.map((settings) => {
            const env = settings?.env;
            const configured =
              env && typeof env === "object" && "ANTHROPIC_BASE_URL" in env ? env : processEnv;
            const base = configured.ANTHROPIC_BASE_URL;
            const token = "ANTHROPIC_AUTH_TOKEN" in configured && configured.ANTHROPIC_AUTH_TOKEN;
            if (typeof base !== "string" || typeof token !== "string" || !token) return undefined;
            const url = URL.parse(base);
            if (!url || url.username || url.password || url.search || url.hash) return undefined;
            return url.origin + url.pathname.replace(/\/+$/, "") === endpoint
              ? Redacted.make(token)
              : undefined;
          }),
        ),
      invalidateCaches: capabilitiesProbeCache.invalidate,
      workspaceRescans: Stream.fromQueue(workspaceRescans),
      // Unreadable settings report no limit; the thread's own notice covers a refused mode.
      runtimeModeLimitsForCwd: (cwd: string) =>
        Effect.tryPromise({
          try: () => import("../../orchestration-v2/Adapters/ClaudeModeAvailability.ts"),
          catch: (cause) =>
            new ClaudeAgentSdkQueryRunnerError({ cause, method: "resolveSettings" }),
        }).pipe(
          Effect.flatMap(({ resolveClaudeModeAvailability }) =>
            resolveClaudeModeAvailability({
              settings: effectiveConfig,
              homePath: configDir,
              customHome,
              cwd,
              fileSystem,
              path,
            }),
          ),
          Effect.map((availability) =>
            availability.autoDisabledBy === undefined
              ? []
              : [{ mode: "auto" as const, reason: availability.autoDisabledBy }],
          ),
          Effect.orElseSucceed(() => []),
          Effect.provideService(HostProcess.HomeDirectory, homeDirectory),
        ),
      snapshotForCwd: (cwd: string) =>
        snapshot.getSnapshot.pipe(
          Effect.flatMap((machineSnapshot) =>
            probeClaudeWorkspaceSnapshot(effectiveConfig, machineSnapshot, cwd, processEnv),
          ),
          Effect.zipWith(workspaceUsage(cwd), (project, scoped) =>
            scoped ? { ...project, usageLimits: scoped.usageLimits } : project,
          ),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        ),
      orchestrationAdapter,
      textGeneration,
      investigatesCheckout: true,
      consumeResetCredit,
      auth,
    } satisfies ProviderInstance;
  }),
};
