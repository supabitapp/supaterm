import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  ForwardCompatibleOptional,
  GitRefName,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
import { IrohRelayUrls } from "./relay.ts";
import { SourceControlProviderKind } from "./sourceControl.ts";

export const ORCHESTRATION_PROTOCOL_VERSION = 2;
export const ORCHESTRATION_PROTOCOL_VERSION_TEXT = "2";
export const ORCHESTRATION_PROTOCOL_QUERY_PARAM = "orchestrationProtocol";
export const ORCHESTRATION_PROTOCOL_HEADER = "x-supaterm-orchestration-protocol";

/** Wire shapes a client understands, comma-separated; a client that omits one gets the older shape. */
export const CLIENT_CAPABILITIES_QUERY_PARAM = "clientCapabilities";
/** Secret fields may hold a secret provider reference instead of a string. */
export const SETTINGS_SECRET_REFERENCES_CAPABILITY = "settingsSecretReferences";
export const HTTP_USAGE_LIMIT_SOURCES_CAPABILITY = "httpUsageLimitSources";
/** Ref names keep Unicode whitespace at their edges, which older clients trim off. */
export const GIT_REF_NAMES_CAPABILITY = "gitRefNames";

export const ExecutionEnvironmentPlatformOs = Schema.Literals([
  "darwin",
  "linux",
  "windows",
  "unknown",
]);
export type ExecutionEnvironmentPlatformOs = typeof ExecutionEnvironmentPlatformOs.Type;

export const ExecutionEnvironmentPlatformArch = Schema.Literals(["arm64", "x64", "other"]);
export type ExecutionEnvironmentPlatformArch = typeof ExecutionEnvironmentPlatformArch.Type;

export const ENVIRONMENT_MACHINE_KINDS = [
  "server",
  "cloud",
  "linux",
  "desktop",
  "laptop",
  "mac-mini",
  "mac-studio",
] as const;
export const EnvironmentMachineKind = Schema.Literals(ENVIRONMENT_MACHINE_KINDS);
export type EnvironmentMachineKind = typeof EnvironmentMachineKind.Type;
export const isEnvironmentMachineKind = Schema.is(EnvironmentMachineKind);

export const ENVIRONMENT_NAME_MAX_LENGTH = 64;
/** The name a server gives itself in settings; empty means its machine name. */
export const EnvironmentName = TrimmedString.check(Schema.isMaxLength(ENVIRONMENT_NAME_MAX_LENGTH));

export const ExecutionEnvironmentPlatform = Schema.Struct({
  os: ExecutionEnvironmentPlatformOs.pipe(
    Schema.catchDecoding(() => Effect.succeedSome("unknown" as const)),
  ),
  arch: ExecutionEnvironmentPlatformArch.pipe(
    Schema.catchDecoding(() => Effect.succeedSome("other" as const)),
  ),
  machine: ForwardCompatibleOptional(EnvironmentMachineKind),
});

/**
 * Lives here (not settings.ts) so orchestration contracts can reference it
 * without an import cycle.
 */
export const ThreadEnvMode = Schema.Literals(["local", "worktree"]);
export type ThreadEnvMode = typeof ThreadEnvMode.Type;

export const WorktreeSubmodules = Schema.Literals(["recursive", "top-level", "none"]);
export type WorktreeSubmodules = typeof WorktreeSubmodules.Type;
export type ExecutionEnvironmentPlatform = typeof ExecutionEnvironmentPlatform.Type;

/** How a server can replace itself with another version when asked over RPC.
    "boot-service" restarts through the launcher-backed boot service.
    "desktop-app" means the supervising desktop app updated and relaunched
    itself, bringing the server back with it. */
export const ServerSelfUpdateMethod = Schema.Literals(["boot-service", "desktop-app"]);
export type ServerSelfUpdateMethod = typeof ServerSelfUpdateMethod.Type;

// Not trimmed: a path that differs from the installed one would update the wrong home.
const InstalledPath = Schema.String.check(Schema.isNonEmpty());

export const ServerInstallation = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(["npx", "pnpm-dlx", "bunx"]) }),
  Schema.Struct({ kind: Schema.Literal("npm-global"), prefix: TrimmedNonEmptyString }),
  // A launcher (script, or a legacy symlink) into a downloaded runtime, as the install script and `supaterm update` leave.
  Schema.Struct({
    kind: Schema.Literal("supaterm-launcher"),
    launcher: InstalledPath,
    baseDir: InstalledPath,
  }),
]);
export type ServerInstallation = typeof ServerInstallation.Type;

export const ServerSelfUpdateCapability = Schema.Literals(["boot-service", "desktop-managed"]);
export type ServerSelfUpdateCapability = typeof ServerSelfUpdateCapability.Type;

export const ExecutionEnvironmentCapabilities = Schema.Struct({
  /** Largest file a client may upload for a turn. */
  fileAttachments: Schema.optionalKey(
    Schema.Struct({
      maxUploadBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      /** The server sees this socket's peer at a Tailscale address, with no proxy between. */
      tailscalePeer: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
  /** The update path clients should offer for this server. Absent on
      servers that must be relaunched manually (dev checkouts, Windows
      foreground runs). */
  serverSelfUpdate: ForwardCompatibleOptional(ServerSelfUpdateCapability),
  threadStop: Schema.optionalKey(Schema.Boolean),
  issues: Schema.optionalKey(Schema.Boolean),
  /** Side chats: hidden `lineage.sideChat` forks. Older servers ignore the fork flag. */
  sideChats: Schema.optionalKey(Schema.Boolean),
  vcsBranchStatus: Schema.optionalKey(Schema.Boolean),
  worktreeLaunchWithoutBaseRef: Schema.optionalKey(Schema.Boolean),
  /** Sent by servers that honor the fastWorktreeCheckout setting. */
  fastWorktreeCheckout: Schema.optionalKey(Schema.Boolean),
  createWorktreeAhead: Schema.optionalKey(Schema.Boolean),
  /** Honors the deleteOldToolCalls setting. */
  deleteOldToolCalls: Schema.optionalKey(Schema.Boolean),
  /** Serves `orchestration.forceStopThread`; hide Force stop where it is absent. */
  threadForceStop: Schema.optionalKey(Schema.Boolean),
  hostPressure: Schema.optionalKey(Schema.Boolean),
  usageLimitSources: Schema.optionalKey(Schema.Boolean),
  /** Honors `modelCatalogOnly`; older servers drop the field and probe every provider. */
  modelCatalogRefresh: Schema.optionalKey(Schema.Boolean),
  /** Absent on older servers and on Windows hosts, which cannot stop a discovered server. */
  localServerStop: Schema.optionalKey(Schema.Boolean),
  /** The server accepts queued-run.start, which sends one held message now. */
  queuedRunStart: Schema.optionalKey(Schema.Boolean),
  /** Serves `/api/preview/tunnel`, which honors `enablePreviewTunnel`. Absent on servers from
      before the tunnel. */
  previewTunnelSetting: Schema.optionalKey(Schema.Boolean),
  previewOffscreenReport: Schema.optionalKey(Schema.Boolean),
  /** Honors `threadLinksOpenApp` in the thread links it gives outside agents. */
  threadLinksSetting: Schema.optionalKey(Schema.Boolean),
  /** Server answers server.getNpmRelease using its configured npm registry. */
  npmReleaseLookup: Schema.optionalKey(Schema.Boolean),
  /** Serves `server.checkSecretSource`; hide the secret check where it is absent. */
  secretSourceCheck: Schema.optionalKey(Schema.Boolean),
  /** Serves `server.listSecretProviderConfigChoices`; the account is typed by hand where it is absent. */
  secretProviderConfigChoices: Schema.optionalKey(Schema.Boolean),
  /** Manual commands must update this install, not the host's default global prefix. */
  serverInstallation: ForwardCompatibleOptional(ServerInstallation),
  serverSelfUpdateProgress: Schema.optionalKey(Schema.Boolean),
  serverUpdateStaging: Schema.optionalKey(Schema.Boolean),
  /** Server keeps `pinned` and `archived` from project.update. Older servers drop them. */
  projectOrganization: Schema.optionalKey(Schema.Boolean),
  threadWorkspaceMoves: Schema.optionalKey(Schema.Boolean),
  ignoredFileListing: Schema.optionalKey(Schema.Boolean),
  /** projects.listIgnoredFiles honors `query`. Older servers ignore it. */
  ignoredFileSearch: Schema.optionalKey(Schema.Boolean),
  /** projects.readFile and projects.writeFile honor `encoding`. Older servers ignore it. */
  base64FileTransfer: Schema.optionalKey(Schema.Boolean),
  /** Opens Windows drive paths (`C:/x`): on Windows, and on Linux under WSL. Older servers omit it. */
  windowsDrivePaths: Schema.optionalKey(Schema.Boolean),
  /** Settings accept `environmentName`, and the descriptor's label follows it live. */
  environmentName: Schema.optionalKey(Schema.Boolean),
  /** The desktop app supervising this server can be driven over RPC:
      server.updateServer runs its check -> download -> relaunch. Absent on
      servers the desktop app does not supervise, where clients tell the user
      to update the app on that machine. */
  desktopAppUpdate: Schema.optionalKey(Schema.Boolean),
  /** The desktop app switches update tracks when a server update request names one. */
  desktopAppChannelSwitch: Schema.optionalKey(Schema.Boolean),
  /** Older servers drop the alert preference, so clients hide the switch there. */
  phoneAlertHold: Schema.optionalKey(Schema.Boolean),
  /** Server links to other environments (`PeerLink`) and its agents can work
      in them. Absent on servers from before linking, which clients must not
      offer linking for. */
  peerLinks: Schema.optionalKey(Schema.Boolean),
  /** Server streams `peerLinks.subscribeChanges`. */
  peerLinkChanges: Schema.optionalKey(Schema.Boolean),
  /** Computers can join this one's fleet, and its agents can work on the fleet's computers. */
  fleetComputers: Schema.optionalKey(Schema.Boolean),
  /** An app pairs once with a fleet and reaches every computer in it. */
  fleetApps: Schema.optionalKey(Schema.Boolean),
  /** Thread shells carry `handoffBlocked`. Older servers hide held runs from the shell and never
      send it, so its absence there does not mean a move would be accepted. */
  threadHandoffBlocked: Schema.optionalKey(Schema.Boolean),
  /** Server has the Thread groups beta and its `threadGroupsEnabled` setting. */
  threadGroups: Schema.optionalKey(Schema.Boolean),
  workflows: Schema.optionalKey(Schema.Boolean),
  /** Server honors `dismissMcpSignIn`; older servers drop it, so clients hide "Don't ask again". */
  mcpSignInDismissal: Schema.optionalKey(Schema.Boolean),
  agentMcpServerUpdates: Schema.optionalKey(Schema.Boolean),
  /** Settings patches take `setProjectMcpServer`; older servers drop it. */
  projectMcpServerEdits: Schema.optionalKey(Schema.Boolean),
  backgroundCompaction: Schema.optionalKey(Schema.Boolean),
  simlockDeviceHosts: Schema.optionalKey(Schema.Boolean),
  /** Server's `/mcp` narrows an OAuth client's modes from `Supaterm-Mode-Limit`, so
      a linked environment's calls keep its agent's limits. Another environment
      links to this one only when it is set. */
  mcpModeLimitHeader: Schema.optionalKey(Schema.Boolean),
  /** Work a linked environment starts here stays within its link
      (`linkOrigin`). Another environment links to this one only when it is
      set, since without it that work could change the user's own threads. */
  linkFence: Schema.optionalKey(Schema.Boolean),
  /** Share links open for everyone who has them, over the relay. Older servers make a link for one
      named person on the tailnet, whatever a client asks for. */
  guestLinksForMany: Schema.optionalKey(Schema.Boolean),
  /** A share link can last an hour, a day or a week. Older servers make every link last a day. */
  guestLinkDurations: Schema.optionalKey(Schema.Boolean),
  /** Serves a thread's stream, history pages and item detail to a link's session
      (`PEER_LINK_THREAD_STREAM_ROUTE`), so a client of the linking environment can read it. */
  linkThreadStream: Schema.optionalKey(Schema.Boolean),
  /** A full-access link can ask this server for a one-time pairing credential for a client
      of the linking environment. Absent on servers from before it. */
  linkClientPairing: Schema.optionalKey(Schema.Boolean),
  /** The same route also mints a pairing code for a link from another environment. */
  linkPairingForLink: Schema.optionalKey(Schema.Boolean),
  /** `supaterm_thread_wait` with `untilDelegatedWorkSettled` names the waited run's own answer as
      `resultRun`, never a run another send started or its restart. */
  runScopedThreadWait: Schema.optionalKey(Schema.Boolean),
  /** Accepts `supaterm_thread_delegation_claims`, which releases threads a linked environment never
      delegated, and `Supaterm-Keep-Link-Expiry`, so that call does not renew the link. */
  delegationClaims: Schema.optionalKey(Schema.Boolean),
  /** Accepts `supaterm_thread_captain_claim`: a captain in a linked environment can take over threads
      here, and this one's captains can take over threads there. */
  captainClaims: Schema.optionalKey(Schema.Boolean),
  threadImport: Schema.optionalKey(Schema.Boolean),
  /** Accepts a gzip-compressed tar for a No project thread move. */
  scratchHandoffGzip: Schema.optionalKey(Schema.Boolean),
  /** Mints pairing codes that approve one agent sign-in at a set level (`AUTO-…`). */
  mcpApprovalCodes: Schema.optionalKey(Schema.Boolean),
  peerLinkPairingCodes: Schema.optionalKey(Schema.Boolean),
  peerLinkCreateOnly: Schema.optionalKey(Schema.Boolean),
  /** Server answers server.prepareTriage. */
  triage: Schema.optionalKey(Schema.Boolean),
  /** Server answers projects.createFromThread. */
  threadProjectFromScratch: Schema.optionalKey(Schema.Boolean),
  webhookTasks: Schema.optionalKey(Schema.Boolean),
  /** Server accepts `{ type: "once" }` scheduled tasks; older servers reject them on save. */
  oneTimeSchedules: Schema.optionalKey(Schema.Boolean),
  /** Server honors `freshContext` on sends; older servers ignore it and keep the old context. */
  freshContext: Schema.optionalKey(Schema.Boolean),
  /** Server saves and runs scheduled task `threadMode`; older servers ignore it. */
  scheduledTaskThreadModes: Schema.optionalKey(Schema.Boolean),
  /** Server holds a steer sent while a run prepares or starts and delivers it once the provider
      turn runs; older servers reject that steer. */
  deferredSteering: Schema.optionalKey(Schema.Boolean),
  /** Refuses a review whose `expectedHeadSha` is no longer the head. Older servers drop the
      field, and the host then reviews its newest commit. */
  pullRequestReviewHeadPin: Schema.optionalKey(Schema.Boolean),
  pullRequestArtifacts: Schema.optionalKey(Schema.Boolean),
  /** Serves a draft's workspace file with `disposition: "attachment"`. Older servers drop the
      field and refuse text files, so a draft keeps its first megabyte there. */
  draftFileDownloads: Schema.optionalKey(Schema.Boolean),
  /** Applies the `modelSelection` of queued-run.edit. Older servers save the text and keep the
      run's model. */
  queuedRunModelEdit: Schema.optionalKey(Schema.Boolean),
  /** Server stores a scheduled task's `sendMode`; older servers drop it and always queue. */
  scheduledTaskSendMode: Schema.optionalKey(Schema.Boolean),
  /** Server saves and runs scheduled task `gateScript`; older servers ignore it. */
  scheduledTaskGateScripts: Schema.optionalKey(Schema.Boolean),
  /** Server can transcribe 16 kHz mono PCM audio on the environment machine. */
  voiceTranscription: Schema.optionalKey(Schema.Boolean),
  cloudVoiceTranscription: Schema.optionalKey(Schema.Boolean),
  openRouterSignIn: Schema.optionalKey(Schema.Boolean),
  /** Server reads 16-bit PCM voice uploads; older servers read only Float32 and reject them. */
  voicePcm16: Schema.optionalKey(Schema.Boolean),
  /** Both modes forward AAC to compatible providers. Decode also supports local STT and WAV-only providers. */
  voiceM4a: Schema.optionalKey(Schema.Literals(["passthrough", "decode"])),
  /**
   * The server config's flags of the same names. A server that names them here lets a client
   * load the shell snapshot before the socket opens, and answers its `resumeFrom`.
   */
  shellThreadFamilies: Schema.optionalKey(Schema.Boolean),
  shellOlderDone: Schema.optionalKey(Schema.Boolean),
  htmlPreviewTheme: Schema.optionalKey(Schema.Boolean),
  threadArtifacts: Schema.optionalKey(Schema.Boolean),
  artifactThumbnails: Schema.optionalKey(Schema.Boolean),
  /** Publishes a pull request refresh when linked-thread answers change; older servers need polling. */
  linkedThreadRefreshes: Schema.optionalKey(Schema.Boolean),
  /** Answers `issues.linkedThreads`, the threads an issue is linked to. */
  issueLinkedThreads: Schema.optionalKey(Schema.Boolean),
  /** Answers `guestShare.list`, the threads shared through a guest link. */
  guestShareList: Schema.optionalKey(Schema.Boolean),
  /** `review.getDiffPreview` answers a group of `files`; older servers ignore the list. */
  reviewFileGroups: Schema.optionalKey(Schema.Boolean),
  /** Reads linked GitHub issues through `issues.summaries`. */
  gitHubIssueSummaries: Schema.optionalKey(Schema.Boolean),
  gitLabIssueSummaries: Schema.optionalKey(Schema.Boolean),
  /** Keeps more than one account per standalone issue tracker; older servers keep one. */
  issueTrackerAccounts: Schema.optionalKey(Schema.Boolean),
  worktreesDirectory: Schema.optionalKey(Schema.Boolean),
  issueTrackerSecretReferences: Schema.optionalKey(Schema.Boolean),
  /** Max count-windowed stream chunks a single WebSocket Ack releases when `?ackWindow=<n>` is set. */
  wsAckWindow: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
});
export type ExecutionEnvironmentCapabilities = typeof ExecutionEnvironmentCapabilities.Type;

export const MAC_SERVICE_DISK_ACCESS_URL =
  "https://supaterm.com/docs/background-service#restore-full-disk-access-on-macos";

/**
 * Clients decode this before comparing protocol versions, so its closed sets must read a newer
 * server's values instead of failing: a decode failure here hides the "update" message.
 */
export const ExecutionEnvironmentDescriptor = Schema.Struct({
  environmentId: EnvironmentId,
  label: TrimmedNonEmptyString,
  platform: ExecutionEnvironmentPlatform,
  serverVersion: TrimmedNonEmptyString,
  macServiceSigningChanged: Schema.optionalKey(Schema.Literal(true)),
  orchestrationProtocolVersion: Schema.Int,
  /** Highest migration this server's database holds; absent on older servers. */
  databaseMigration: Schema.optionalKey(Schema.Int),
  relayEndpoint: Schema.optionalKey(Schema.String),
  relayUrl: Schema.optionalKey(Schema.String),
  /** The relays this host is reached through. */
  irohRelayUrls: ForwardCompatibleOptional(IrohRelayUrls),
  alwaysOn: Schema.optionalKey(Schema.Boolean),
  capabilities: ExecutionEnvironmentCapabilities,
});
export type ExecutionEnvironmentDescriptor = typeof ExecutionEnvironmentDescriptor.Type;

export function withEnvironmentUptime(
  environment: ExecutionEnvironmentDescriptor,
  alwaysOn: boolean | null,
): ExecutionEnvironmentDescriptor {
  if ((environment.alwaysOn ?? null) === alwaysOn) return environment;
  const { alwaysOn: _previous, ...rest } = environment;
  return alwaysOn === null ? rest : { ...rest, alwaysOn };
}

export const RepositoryIdentityLocator = Schema.Struct({
  source: Schema.Literal("git-remote"),
  remoteName: GitRefName,
  remoteUrl: TrimmedNonEmptyString,
});
export type RepositoryIdentityLocator = typeof RepositoryIdentityLocator.Type;

export const RepositoryOrigin = Schema.Struct({
  canonicalKey: TrimmedNonEmptyString,
  remoteUrl: Schema.optionalKey(TrimmedNonEmptyString),
  displayName: Schema.optionalKey(TrimmedNonEmptyString),
});
export type RepositoryOrigin = typeof RepositoryOrigin.Type;

export const RepositoryIdentity = Schema.Struct({
  canonicalKey: TrimmedNonEmptyString,
  locator: RepositoryIdentityLocator,
  webUrl: Schema.optionalKey(TrimmedNonEmptyString),
  /** Work tree root, or the git dir for a bare repository. */
  rootPath: Schema.optionalKey(TrimmedNonEmptyString),
  displayName: Schema.optionalKey(TrimmedNonEmptyString),
  provider: Schema.optionalKey(SourceControlProviderKind),
  owner: Schema.optionalKey(TrimmedNonEmptyString),
  name: Schema.optionalKey(TrimmedNonEmptyString),
  origin: Schema.optionalKey(RepositoryOrigin),
});
export type RepositoryIdentity = typeof RepositoryIdentity.Type;

export function repositoryGroupingKeyOf(
  identity: Pick<RepositoryIdentity, "canonicalKey" | "origin">,
): string {
  return identity.origin?.canonicalKey ?? identity.canonicalKey;
}

export function repositoryGroupingDisplayNameOf(identity: RepositoryIdentity): string | undefined {
  return identity.origin
    ? (identity.origin.displayName ?? identity.origin.canonicalKey)
    : identity.displayName;
}

export const ScopedProjectRef = Schema.Struct({
  environmentId: EnvironmentId,
  projectId: ProjectId,
});
export type ScopedProjectRef = typeof ScopedProjectRef.Type;

export const ScopedThreadRef = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
});
export type ScopedThreadRef = typeof ScopedThreadRef.Type;
