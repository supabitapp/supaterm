import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@supaterm/contracts/chatAttachment";
import {
  ORCHESTRATION_PROTOCOL_VERSION,
  type ExecutionEnvironmentDescriptor,
} from "@supaterm/contracts/environment";
import type { ServerSettingsError } from "@supaterm/contracts/settings";
import { findVoiceDecoder } from "@supaterm/shared/m4a";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { MAX_SOCKET_ACK_WINDOW } from "@supaterm/shared/socketFrameParts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";

import packageJson from "../../package.json" with { type: "json" };
import { resolveServerInstallation } from "../cli/invocation.ts";
import { isSpeechPlatformSupported } from "../speech/platform.ts";
import { resolveServerSelfUpdateCapability } from "../service/selfUpdate.ts";
import { macServiceSigningChanged } from "../service/servicePreflight.ts";
import { resolveServiceLauncherMode } from "../service/serviceLauncherClient.ts";
import * as ServerConfig from "../config.ts";
import { databaseMigrationHead } from "../persistence/databaseMigrationHead.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import { opensWindowsDrivePaths } from "../workspace/hostDrivePath.ts";
import { resolveServerEnvironmentLabel } from "./ServerEnvironmentLabel.ts";
import { detectServerEnvironmentMachineKind } from "./ServerEnvironmentMachine.ts";

export class ServerEnvironmentIdPersistenceError extends Schema.TaggedError<ServerEnvironmentIdPersistenceError>()(
  "ServerEnvironmentIdPersistenceError",
  {
    operation: Schema.Literals(["check", "read", "write", "initialize"]),
    environmentIdPath: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    if (this.operation === "initialize") {
      return `Server environment ID file is missing or empty after initialization at '${this.environmentIdPath}'.`;
    }
    return `Server environment ID ${this.operation} failed at '${this.environmentIdPath}'.`;
  }
}

export class ServerEnvironment extends Context.Service<
  ServerEnvironment,
  {
    readonly getEnvironmentId: Effect.Effect<EnvironmentId>;
    readonly getDescriptor: Effect.Effect<ExecutionEnvironmentDescriptor>;
    readonly alwaysOnChanges?: Stream.Stream<boolean | null>;
  }
>()("supaterm/environment/ServerEnvironment") {}

export class ServerEnvironmentIdentity extends Context.Service<
  ServerEnvironmentIdentity,
  {
    readonly getEnvironmentId: Effect.Effect<EnvironmentId>;
  }
>()("supaterm/environment/ServerEnvironment/ServerEnvironmentIdentity") {}

function platformOs(platform: NodeJS.Platform): ExecutionEnvironmentDescriptor["platform"]["os"] {
  switch (platform) {
    case "darwin":
      return "darwin";
    case "linux":
      return "linux";
    case "win32":
      return "windows";
    default:
      return "unknown";
  }
}

function platformArch(
  architecture: NodeJS.Architecture,
): ExecutionEnvironmentDescriptor["platform"]["arch"] {
  switch (architecture) {
    case "arm64":
      return "arm64";
    case "x64":
      return "x64";
    default:
      return "other";
  }
}

const makeIdentity = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const random = yield* SecureRandom.SecureRandom;

  const readPersistedEnvironmentId = Effect.gen(function* () {
    const exists = yield* fileSystem.exists(serverConfig.environmentIdPath).pipe(
      Effect.mapError(
        (cause) =>
          new ServerEnvironmentIdPersistenceError({
            operation: "check",
            environmentIdPath: serverConfig.environmentIdPath,
            cause,
          }),
      ),
    );
    if (!exists) {
      return null;
    }

    const raw = yield* fileSystem.readFileString(serverConfig.environmentIdPath).pipe(
      Effect.map((value) => value.trim()),
      Effect.mapError(
        (cause) =>
          new ServerEnvironmentIdPersistenceError({
            operation: "read",
            environmentIdPath: serverConfig.environmentIdPath,
            cause,
          }),
      ),
    );

    return raw.length > 0 ? raw : null;
  });

  const persistEnvironmentId = Effect.fn("ServerEnvironmentIdentity.persistEnvironmentId")(
    function* (value: string, mode: "create" | "recover") {
      const destinationPath =
        mode === "recover"
          ? `${serverConfig.environmentIdPath}.recovery`
          : serverConfig.environmentIdPath;
      const tempPath = yield* fileSystem.makeTempFileScoped({
        directory: serverConfig.stateDir,
        prefix: ".environment-id-",
      });
      yield* fileSystem.writeFileString(tempPath, `${value}\n`);
      // Publish the completed file without replacing an ID created by another process.
      yield* fileSystem.link(tempPath, destinationPath).pipe(
        Effect.catchIf(
          (cause) => cause.reason._tag === "AlreadyExists",
          () => Effect.void,
        ),
      );
      if (mode === "recover") {
        // Keep the recovery ID so delayed initializers also publish the same winner.
        yield* fileSystem.remove(tempPath);
        yield* fileSystem.copyFile(destinationPath, tempPath);
        yield* fileSystem.rename(tempPath, serverConfig.environmentIdPath);
      }
    },
    Effect.scoped,
    Effect.mapError(
      (cause) =>
        new ServerEnvironmentIdPersistenceError({
          operation: "write",
          environmentIdPath: serverConfig.environmentIdPath,
          cause,
        }),
    ),
  );

  let environmentIdRaw = yield* readPersistedEnvironmentId;
  if (!environmentIdRaw) {
    const generated = yield* random.uuidV4();
    yield* persistEnvironmentId(generated, "create");
    let winner = yield* readPersistedEnvironmentId;
    if (winner === null) {
      yield* persistEnvironmentId(generated, "recover");
      winner = yield* readPersistedEnvironmentId;
    }
    if (winner === null) {
      return yield* new ServerEnvironmentIdPersistenceError({
        operation: "initialize",
        environmentIdPath: serverConfig.environmentIdPath,
      });
    }
    environmentIdRaw = winner;
  }

  const environmentId = EnvironmentId.make(environmentIdRaw);
  return ServerEnvironmentIdentity.of({
    getEnvironmentId: Effect.succeed(environmentId),
  });
});

const make = Effect.fn("ServerEnvironment.make")(function* <R>(
  readName: Effect.Effect<string, ServerSettingsError, R>,
  currentVersion: string,
) {
  const path = yield* Path.Path;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const identity = yield* ServerEnvironmentIdentity;
  const hostPlatform = yield* HostProcess.Platform;
  const hostArchitecture = yield* HostProcess.Architecture;
  const hostLibc = hostPlatform === "linux" ? yield* HostProcess.LinuxLibc : undefined;
  const environmentId = yield* identity.getEnvironmentId;
  const cwdBaseName = path.basename(serverConfig.cwd).trim();
  // Host label and machine probes spawn OS commands; run them concurrently with startup and join on descriptor reads.
  const hostMetadataFiber = yield* Effect.all(
    {
      label: resolveServerEnvironmentLabel({ cwdBaseName }),
      machine: detectServerEnvironmentMachineKind(),
    },
    { concurrency: "unbounded" },
  ).pipe(Effect.forkScoped);
  const launcher = yield* resolveServiceLauncherMode({ currentVersion });
  const serverSelfUpdate = resolveServerSelfUpdateCapability({
    desktopManaged: serverConfig.mode === "desktop",
    launcherManaged: launcher.managed,
  });
  const serverInstallation = serverSelfUpdate === null ? yield* resolveServerInstallation : null;
  // The desktop reports whether it can install updates; requests travel over its control fd.
  const desktopAppUpdate =
    serverSelfUpdate === "desktop-managed" &&
    serverConfig.desktopAppUpdate === true &&
    serverConfig.desktopTelemetryControlFd !== undefined;

  const signingChanged =
    serverSelfUpdate === "boot-service" &&
    (yield* macServiceSigningChanged(serverConfig.baseDir, currentVersion, "record"));
  const databaseMigration = databaseMigrationHead(serverConfig.dbPath);
  const windowsDrivePaths = yield* opensWindowsDrivePaths();
  const baseDescriptor: Omit<ExecutionEnvironmentDescriptor, "label" | "platform"> = {
    environmentId,
    serverVersion: currentVersion,
    ...(signingChanged ? { macServiceSigningChanged: true } : {}),
    orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
    ...(databaseMigration === undefined ? {} : { databaseMigration }),
    capabilities: {
      fileAttachments: { maxUploadBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES },
      threadStop: true,
      guestLinksForMany: true,
      guestLinkDurations: true,
      issues: true,
      threadArtifacts: true,
      artifactThumbnails: true,
      linkedThreadRefreshes: true,
      issueLinkedThreads: true,
      gitHubIssueSummaries: true,
      guestShareList: true,
      gitLabIssueSummaries: true,
      reviewFileGroups: true,
      issueTrackerAccounts: true,
      issueTrackerSecretReferences: true,
      worktreesDirectory: true,
      sideChats: true,
      vcsBranchStatus: true,
      worktreeLaunchWithoutBaseRef: true,
      fastWorktreeCheckout: true,
      // A Mac clones its cached checkout instead, which is about as fast.
      ...(hostPlatform === "darwin" ? {} : { createWorktreeAhead: true }),
      threadForceStop: true,
      hostPressure: true,
      usageLimitSources: true,
      modelCatalogRefresh: true,
      threadWorkspaceMoves: true,
      ...(hostPlatform === "win32" ? {} : { localServerStop: true }),
      queuedRunStart: true,
      previewTunnelSetting: true,
      previewOffscreenReport: true,
      threadLinksSetting: true,
      environmentName: true,
      projectOrganization: true,
      ignoredFileListing: true,
      ignoredFileSearch: true,
      base64FileTransfer: true,
      windowsDrivePaths,
      triage: true,
      threadProjectFromScratch: true,
      webhookTasks: true,
      oneTimeSchedules: true,
      freshContext: true,
      scheduledTaskThreadModes: true,
      scheduledTaskSendMode: true,
      scheduledTaskGateScripts: true,
      deferredSteering: true,
      pullRequestReviewHeadPin: true,
      pullRequestArtifacts: true,
      draftFileDownloads: true,
      queuedRunModelEdit: true,
      voiceTranscription: isSpeechPlatformSupported(hostPlatform, hostArchitecture, hostLibc),
      cloudVoiceTranscription: true,
      openRouterSignIn: true,
      voicePcm16: true,
      voiceM4a: (yield* findVoiceDecoder) ? "decode" : "passthrough",
      npmReleaseLookup: true,
      secretSourceCheck: true,
      secretProviderConfigChoices: true,
      ...(serverSelfUpdate === null ? {} : { serverSelfUpdate }),
      ...(serverInstallation === null ? {} : { serverInstallation }),
      ...(serverSelfUpdate === "boot-service" || desktopAppUpdate
        ? { serverSelfUpdateProgress: true }
        : {}),
      ...(serverSelfUpdate === "boot-service" ? { serverUpdateStaging: true } : {}),
      ...(desktopAppUpdate ? { desktopAppUpdate: true, desktopAppChannelSwitch: true } : {}),
      phoneAlertHold: true,
      peerLinks: true,
      peerLinkChanges: true,
      fleetComputers: true,
      fleetApps: true,
      threadHandoffBlocked: true,
      threadGroups: true,
      workflows: true,
      mcpSignInDismissal: true,
      agentMcpServerUpdates: true,
      projectMcpServerEdits: true,
      backgroundCompaction: true,
      simlockDeviceHosts: true,
      mcpModeLimitHeader: true,
      linkFence: true,
      linkThreadStream: true,
      linkClientPairing: true,
      linkPairingForLink: true,
      threadImport: true,
      scratchHandoffGzip: true,
      runScopedThreadWait: true,
      delegationClaims: true,
      captainClaims: true,
      mcpApprovalCodes: true,
      peerLinkPairingCodes: true,
      peerLinkCreateOnly: true,
      shellThreadFamilies: true,
      shellOlderDone: true,
      htmlPreviewTheme: true,
      wsAckWindow: MAX_SOCKET_ACK_WINDOW,
      deleteOldToolCalls: true,
    },
  };

  // A settings `environmentName` renames this environment live; empty uses the machine's name.
  // Settings are cached in memory, but a reload can wait on disk, so a stall keeps the last name.
  let lastEnvironmentName = "";
  const environmentName = readName.pipe(
    Effect.provideContext(yield* Effect.context<R>()),
    Effect.map((name) => {
      lastEnvironmentName = name.trim();
      return lastEnvironmentName;
    }),
    Effect.timeoutOption("1 second"),
    Effect.map(Option.getOrElse(() => lastEnvironmentName)),
    Effect.orElseSucceed(() => lastEnvironmentName),
  );

  return ServerEnvironment.of({
    getEnvironmentId: Effect.succeed(environmentId),
    getDescriptor: Effect.gen(function* () {
      const [{ label: machineLabel, machine }, name] = yield* Effect.all(
        [Fiber.join(hostMetadataFiber), environmentName],
        { concurrency: "unbounded" },
      );
      return {
        ...baseDescriptor,
        label: name || machineLabel,
        platform: {
          os: platformOs(hostPlatform),
          arch: platformArch(hostArchitecture),
          ...(machine === null ? {} : { machine }),
        },
      };
    }),
  });
});

export const layerIdentity = Layer.effect(ServerEnvironmentIdentity, makeIdentity);

/**
 * ServerEnvironment is acquired from persisted filesystem and host-process
 * state. It intentionally has no fallback Layer.succeed value: callers must
 * provide the external platform services and a ServerConfig.
 */
export const layerWithName = <R>(
  readName: Effect.Effect<string, ServerSettingsError, R>,
  currentVersion = packageJson.version,
) =>
  Layer.effect(ServerEnvironment, make(readName, currentVersion)).pipe(
    Layer.provideMerge(layerIdentity),
    Layer.provide(ProcessRunner.layer),
  );

export const layer = layerWithName(
  ServerSettings.ServerSettingsService.use((settings) =>
    settings.getSettings.pipe(Effect.map((value) => value.environmentName)),
  ),
);

export const layerCli = layerWithName(ServerSettings.readEnvironmentName);
