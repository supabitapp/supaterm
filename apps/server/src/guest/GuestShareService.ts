import {
  CommandId,
  GuestMessageId,
  GuestShareId,
  MessageId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import { type ChatAttachment, ChatAttachmentId } from "@supaterm/contracts/chatAttachment";
import {
  formatGuestLink,
  GUEST_SHARE_TTL_MS,
  GuestShareCreateError,
  guestShareDuration,
  guestLinkShareId,
  guestShareAccess,
  type GuestShareCreateInput,
  type GuestShareCreateResult,
  type GuestCancelRequest,
  type GuestHoldRequest,
  type GuestRespondRequest,
  type GuestStopRequest,
  type GuestSubmitRequest,
  type ThreadGuestShare,
} from "@supaterm/contracts/guestShare";
import type { GuestSkills, GuestStreamEvent } from "@supaterm/contracts/guestStream";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2CommandOutputFrame,
  OrchestrationV2DomainEvent,
  OrchestrationV2GetTurnItemResult,
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadStreamItem,
} from "@supaterm/contracts/orchestrationV2";
import { publishesIrohHomeRelay } from "@supaterm/contracts/relay";
import { htmlRenderFromToolItem } from "@supaterm/shared/toolOutput";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { base64UrlEncode, timingSafeEqualBase64Url } from "../auth/utils.ts";
import * as HistoryReads from "../diagnostics/HistoryReads.ts";
import * as PayloadSigner from "../auth/PayloadSigner.ts";
import {
  attachmentFileExtension,
  createAttachmentId,
  removeAttachmentFiles,
  resolveAttachmentPath,
  resolveAttachmentPathById,
  threadHtmlRenderAttachmentIds,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as CommandOutputHub from "../orchestration-v2/CommandOutputHub.ts";
import { GuestDispatch } from "../orchestration-v2/GuestDispatch.ts";
import { GUEST_FAILURE } from "../orchestration-v2/GuestShareDecider.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadViewers from "../orchestration-v2/ThreadViewers.ts";
import {
  buildBoundedThreadProjection,
  computeLatestLocalTurnOrdinal,
  THREAD_HISTORY_PAGE_POLICY,
  THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
} from "../orchestration-v2/threadHistoryPaging.ts";
import { coalesceThreadLiveStream } from "../orchestration-v2/ThreadLiveEventCoalescer.ts";
import {
  boundedSnapshotResponseFields,
  withLiveTextDeltas,
} from "../orchestration-v2/ThreadStream.ts";
import {
  compactHistoryPageForWire,
  compactThreadStreamItemForWire,
  isToolOutputExpired,
  makeLiveBodyDeduper,
  projectThreadProjectionForWire,
  projectTurnItemForDetail,
  threadStreamEventItem,
} from "../orchestration-v2/WireProjection.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { makeGuestActions } from "./guestActions.ts";
import { GuestRelay, type GuestRelayReach } from "./GuestRelay.ts";
import { makeGuestCursors } from "./guestCursor.ts";
import {
  guestEvent,
  guestHistoryPage,
  guestItem,
  guestProjection,
  isShownToGuest,
} from "./guestItems.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { guestShareView, guestThreadModel } from "./guestView.ts";
import {
  classifyGuestUploads,
  GUEST_UPLOAD_HEADER_BYTES,
  type GuestUpload,
  matchesImageSignature,
  replyImageType,
} from "./guestAttachments.ts";

const SIGNING_SECRET_NAME = "guest-share-signing-key";
const SHARE_ID_BYTES = 16;
const TOKEN_SIGNATURE_BYTES = 16;
// How soon an open read notices that its link stopped working, such as the relay
// being off. Closing or replacing the link ends the main stream at once.
const ACCESS_RECHECK_INTERVAL = Duration.seconds(30);

const GUEST_ACCESS_MESSAGES = {
  ...GUEST_FAILURE,
  invalid: "This link is not valid.",
  paused: "Links are paused on your computer.",
  unavailable: "This item is not available.",
  rejected: "Your computer rejected this request.",
  empty: "Write a message or attach a file.",
  too_many_files: "Attach up to 4 files to a message.",
  too_large: "Attached files can total up to 10 MB per message.",
  too_fast: "That was a lot at once. Wait a few seconds and try again.",
  unsupported_file: "This file cannot be attached. Images must be PNG, JPEG, GIF, or WebP.",
  files_full: GUEST_FAILURE.filesFull,
  queue_full: GUEST_FAILURE.queueFull,
} as const;

/** What a guest is told. The message comes from `reason`, never from a cause. */
export class GuestShareAccessError extends Schema.TaggedError<GuestShareAccessError>()(
  "GuestShareAccessError",
  {
    reason: Schema.Literals([
      "invalid",
      "inactive",
      "paused",
      "queue_full",
      "unavailable",
      "rejected",
      "empty",
      "too_many_files",
      "too_large",
      "unsupported_file",
      "files_full",
      "too_fast",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return GUEST_ACCESS_MESSAGES[this.reason];
  }
}

const guestFailureReason = (cause: unknown): GuestShareAccessError["reason"] =>
  cause === GUEST_FAILURE.inactive
    ? "inactive"
    : cause === GUEST_FAILURE.filesFull
      ? "files_full"
      : cause === GUEST_FAILURE.queueFull
        ? "queue_full"
        : "rejected";

const inactive = new GuestShareAccessError({ reason: "inactive" });

export class GuestShareService extends Context.Service<
  GuestShareService,
  {
    readonly create: (
      input: GuestShareCreateInput,
    ) => Effect.Effect<GuestShareCreateResult, GuestShareCreateError>;
    /** Succeeds while the link works and lets its guests send. */
    readonly checkSender: (token: string) => Effect.Effect<void, GuestShareAccessError>;
    /** Interrupts the shared thread's running turn, for a guest whose link lets it send. */
    readonly stop: (
      token: string,
      request: GuestStopRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Answers a one-time approval or a question the agent waits on, for such a guest. */
    readonly respond: (
      token: string,
      request: GuestRespondRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Keeps a question from lapsing while such a guest writes its answer. */
    readonly holdQuestion: (
      token: string,
      request: GuestHoldRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Stores the guest's files as the thread's attachments and records the message with them. */
    readonly submit: (
      token: string,
      request: GuestSubmitRequest,
      uploads: ReadonlyArray<GuestUpload>,
    ) => Effect.Effect<void, GuestShareAccessError>;
    readonly stream: (
      token: string,
    ) => Effect.Effect<Stream.Stream<GuestStreamEvent>, GuestShareAccessError>;
    /** The file of an HTML render in the shared thread, and its title. */
    readonly render: (
      token: string,
      itemId: string,
    ) => Effect.Effect<{ readonly path: string; readonly title: string }, GuestShareAccessError>;
    /** One item of the shared thread, as the owner's expanded row loads it, without file diffs. */
    readonly item: (
      token: string,
      itemId: string,
    ) => Effect.Effect<OrchestrationV2GetTurnItemResult, GuestShareAccessError>;
    /** Older turns of the shared thread, as the owner's client pages them. */
    readonly history: (
      token: string,
      cursor: string,
    ) => Effect.Effect<OrchestrationV2ThreadHistoryPage, GuestShareAccessError>;
    /** A command's output frames, as the owner's expanded row gets them, until the link ends. */
    readonly commandOutput: (
      token: string,
      itemId: string,
    ) => Effect.Effect<Stream.Stream<OrchestrationV2CommandOutputFrame>, GuestShareAccessError>;
    /** A file in the shared thread. */
    readonly attachment: (
      token: string,
      attachmentId: string,
    ) => Effect.Effect<
      { readonly path: string; readonly attachment: ChatAttachment },
      GuestShareAccessError
    >;
    /** The skills such a guest's message can name. */
    readonly skills: (
      token: string,
    ) => Effect.Effect<typeof GuestSkills.Type, GuestShareAccessError>;
    /** Withdraws a message sent over this link that has not started. */
    readonly cancel: (
      token: string,
      request: GuestCancelRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** An image on the host that the agent reply `itemId` shows, and its type. */
    readonly media: (
      token: string,
      itemId: string,
      path: string,
    ) => Effect.Effect<{ readonly path: string; readonly mimeType: string }, GuestShareAccessError>;
  }
>()("supaterm/guest/GuestShareService") {}

/** The thread record an event carries, for the share and the view. */
const threadOf = (event: OrchestrationV2DomainEvent): OrchestrationV2AppThread | null => {
  switch (event.type) {
    case "thread.guest-share-updated":
    case "thread.metadata-updated":
    case "thread.model-selection-updated":
    case "thread.provider-switched":
    // Raising the mode ends a link that lets its guest send.
    case "thread.runtime-mode-updated":
      return event.payload;
    default:
      return null;
  }
};

/** A machine nobody named goes by its hostname, which can be its address, as on a cloud server. */
const HOST_ADDRESS = /\d+(?:[.-]\d+){3}|\S\.[a-z]{2,}/i;

const make = Effect.gen(function* () {
  const observe = yield* HistoryReads.HistoryReads;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const viewers = yield* ThreadViewers.ThreadViewers;
  const commandOutputs = yield* CommandOutputHub.CommandOutputHub;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
  const guestRelay = yield* GuestRelay;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const documents = yield* DocumentText.DocumentText;
  const signer = yield* PayloadSigner.make(SIGNING_SECRET_NAME);
  const cursors = makeGuestCursors(signer);
  /** A truncated HMAC keeps links short. 128 bits is still far beyond guessing range. */
  const signature = (shareId: string) =>
    signer.sign(`guest-link:${shareId}`).pipe(
      Effect.orDie,
      Effect.map((signed) =>
        base64UrlEncode(Buffer.from(signed, "base64url").subarray(0, TOKEN_SIGNATURE_BYTES)),
      ),
    );

  // A link's token is `<shareId>.<signature>`, derived from the share id, so nothing secret is
  // stored and replacing or closing the share in the thread projection revokes it.
  // Untraced: runs on every guest request.
  const verifyToken = Effect.fnUntraced(function* (token: string) {
    const shareId = guestLinkShareId(token);
    if (shareId === null) return null;
    const expected = yield* signature(shareId);
    return timingSafeEqualBase64Url(token.slice(shareId.length + 1), expected)
      ? GuestShareId.make(shareId)
      : null;
  });

  // Where each share is. Read from the projection once; this service opens every share after that.
  // An entry whose thread has moved on is harmless: the live share decides.
  const shares = yield* Effect.cachedInvalidateWithTTL(
    orchestrator.listGuestShares.pipe(
      Effect.map((rows) => new Map(rows.map((row) => [row.shareId, row.threadId] as const))),
    ),
    Duration.infinity,
  ).pipe(Effect.map(([read, invalidate]) => read.pipe(Effect.tapError(() => invalidate))));

  const dispatchGuestCommand = (
    command: Parameters<Orchestrator.OrchestratorV2["Service"]["dispatch"]>[0],
  ) =>
    orchestrator.dispatch(command).pipe(
      Effect.mapError(
        (error) =>
          new GuestShareAccessError({
            reason: guestFailureReason("cause" in error ? error.cause : undefined),
          }),
      ),
    );

  const commandId = (label: string) =>
    random.uuidV4().pipe(
      Effect.map((uuid) => CommandId.make(`server:guest-share:${label}:${uuid}`)),
      Effect.orDie,
    );

  /** The thread's share unless it ended: replaced, stopped, expired or archived. */
  const liveShare = Effect.fnUntraced(function* (threadId: ThreadId, shareId: GuestShareId) {
    const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
    const share = thread.guestShare;
    return share &&
      share.id === shareId &&
      thread.archivedAt === null &&
      thread.deletedAt === null &&
      DateTime.toEpochMillis(yield* DateTime.now) < Date.parse(share.expiresAt)
      ? { thread, share }
      : null;
  });
  /** Whether a live share's link works now. Turning sharing or the relay back on resumes it. */
  const isServed = (share: ThreadGuestShare) =>
    // A link from before relay links points at another host, where this server no longer answers.
    share.host === guestRelay.siteUrl.host ? guestRelay.allowed : Effect.succeed(false);

  /** Checks a link's token against the live share. */
  const authorize = Effect.fn("GuestShareService.authorize")(function* (token: string) {
    const shareId = yield* verifyToken(token);
    if (shareId === null) return yield* new GuestShareAccessError({ reason: "invalid" });
    const threadId = (yield* shares.pipe(Effect.mapError(() => inactive))).get(shareId);
    if (threadId === undefined) return yield* inactive;
    const live = yield* liveShare(threadId, shareId).pipe(Effect.mapError(() => inactive));
    if (live === null) return yield* inactive;
    if (!(yield* isServed(live.share))) {
      return yield* new GuestShareAccessError({ reason: "paused" });
    }
    return live;
  });

  const linkTo = Effect.fnUntraced(function* (
    { endpointId, relayUrls }: GuestRelayReach,
    share: ThreadGuestShare,
  ) {
    const url = formatGuestLink(guestRelay.siteUrl.origin, {
      token: `${share.id}.${yield* signature(share.id)}`,
      endpointId,
      relayUrls: publishesIrohHomeRelay(relayUrls) ? [] : relayUrls,
    });
    return { url, share };
  });

  // Two devices asking at once get the same link instead of ending each other's.
  const createLock = yield* Semaphore.make(1);
  const create = Effect.fn("GuestShareService.create")(function* (input: GuestShareCreateInput) {
    const readFailed = () => new GuestShareCreateError({ reason: "read_failed" });
    // The endpoint is up before the share exists, so the link works the moment it is copied.
    const reach = yield* guestRelay.reach;
    const { host } = guestRelay.siteUrl;
    const access = input.access ?? "view";
    const { thread: before } = yield* orchestrator
      .getThreadRecords(input.threadId, [])
      .pipe(Effect.mapError(readFailed));
    // Asking again for the link people already have must not end it.
    const current = before.guestShare
      ? yield* liveShare(input.threadId, before.guestShare.id).pipe(Effect.mapError(readFailed))
      : null;
    if (
      current?.share.host === host &&
      guestShareAccess(current.share) === access &&
      (input.duration ?? guestShareDuration(current.share)) === guestShareDuration(current.share) &&
      (input.shareId ?? current.share.id) === current.share.id
    ) {
      return yield* linkTo(reach, current.share);
    }
    if (input.shareId !== undefined) return yield* new GuestShareCreateError({ reason: "changed" });
    const shareId = GuestShareId.make(base64UrlEncode(yield* random.randomBytes(SHARE_ID_BYTES)));
    const now = yield* DateTime.now;
    const expiresAt = DateTime.formatIso(
      DateTime.add(now, { milliseconds: GUEST_SHARE_TTL_MS[input.duration ?? "day"] }),
    );
    yield* orchestrator
      .dispatch({
        type: "thread.guest-share.open",
        commandId: yield* commandId("open"),
        threadId: input.threadId,
        shareId,
        host,
        expiresAt,
        access,
      })
      .pipe(
        // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error that carries only a reason code clients match on
        Effect.mapError(() => new GuestShareCreateError({ reason: "thread_unavailable" })),
      );
    const known = yield* shares.pipe(Effect.mapError(readFailed));
    known.set(shareId, input.threadId);
    if (before.guestShare) known.delete(before.guestShare.id);
    const { thread } = yield* orchestrator
      .getThreadRecords(input.threadId, [])
      .pipe(Effect.mapError(readFailed));
    if (!thread.guestShare || thread.guestShare.id !== shareId) {
      return yield* new GuestShareCreateError({ reason: "changed" });
    }
    return yield* linkTo(reach, thread.guestShare);
  }, createLock.withPermit);

  const actions = makeGuestActions({
    orchestrator,
    authorize,
    dispatch: dispatchGuestCommand,
    commandId,
    refuse: (reason) => new GuestShareAccessError({ reason }),
  });

  const checkSender = Effect.fn("GuestShareService.checkSender")(function* (token: string) {
    yield* actions.authorizeSender(token);
  });

  const uploadFailed = new GuestShareAccessError({ reason: "rejected" });
  const removeStored = (attachments: ReadonlyArray<ChatAttachment>) =>
    Effect.forEach(
      attachments,
      (attachment) => {
        const path = resolveAttachmentPath({ attachmentsDir, attachment });
        return path === null
          ? Effect.void
          : removeAttachmentFiles(fileSystem, path).pipe(Effect.ignore);
      },
      { discard: true },
    );

  /**
   * Checks the files and stores them as the thread's attachments.
   */
  const storeUploads = Effect.fn("GuestShareService.storeUploads")(function* (
    threadId: ThreadId,
    uploads: ReadonlyArray<GuestUpload>,
  ) {
    const inspected = yield* Effect.forEach(uploads, (upload) =>
      Effect.gen(function* () {
        const info = yield* fileSystem.stat(upload.path);
        const file = yield* fileSystem.open(upload.path, { flag: "r" });
        const header = Option.getOrElse(
          yield* file.readAlloc(GUEST_UPLOAD_HEADER_BYTES),
          () => new Uint8Array(),
        );
        return { ...upload, sizeBytes: Number(info.size), header };
      }).pipe(
        Effect.scoped,
        Effect.mapError(() => uploadFailed),
      ),
    );
    const classified = classifyGuestUploads(inspected);
    if (!classified.ok) return yield* new GuestShareAccessError({ reason: classified.reason });
    const stored: Array<ChatAttachment> = [];
    yield* Effect.forEach(
      classified.attachments,
      (draft, index) =>
        Effect.gen(function* () {
          const id = createAttachmentId(
            threadId,
            draft.type === "file" ? attachmentFileExtension(draft.name) : undefined,
          );
          if (id === null) return yield* uploadFailed;
          const attachment: ChatAttachment = { ...draft, id: ChatAttachmentId.make(id) };
          const path = resolveAttachmentPath({ attachmentsDir, attachment });
          if (path === null) return yield* uploadFailed;
          yield* fileSystem.makeDirectory(attachmentsDir, { recursive: true });
          yield* fileSystem.copyFile(uploads[index]!.path, path);
          stored.push(attachment);
          yield* documents.ensure(path);
        }).pipe(Effect.mapError(() => uploadFailed)),
      { discard: true },
    ).pipe(Effect.onError(() => removeStored(stored)));
    return stored;
  });

  const submit = Effect.fn("GuestShareService.submit")(function* (
    token: string,
    request: GuestSubmitRequest,
    uploads: ReadonlyArray<GuestUpload>,
  ) {
    const { thread, share } = yield* actions.authorizeSender(token);
    if (request.text === "" && uploads.length === 0) {
      return yield* new GuestShareAccessError({ reason: "empty" });
    }
    yield* actions.spendAllowance(share.id);
    // Ids derived from the page's own id make a repeated send the same command, which runs once.
    const submission = `${share.id}:${request.submissionId}`;
    const attachments = yield* storeUploads(thread.id, uploads);
    const sendCommandId = CommandId.make(`server:guest-share:send:${submission}`);
    yield* dispatchGuestCommand({
      type: "message.dispatch",
      commandId: sendCommandId,
      threadId: thread.id,
      messageId: MessageId.make(sendCommandId),
      text: request.text,
      attachments,
      deliveryIntent: "auto",
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    }).pipe(
      Effect.provideService(GuestDispatch, {
        shareId: share.id,
        messageId: GuestMessageId.make(submission),
      }),
      Effect.onError(() => removeStored(attachments)),
      // A second copy of one send replays the first: the message has the first copy's files.
      Effect.flatMap((result) =>
        result.replayed === true ? removeStored(attachments) : Effect.void,
      ),
    );
  });

  const projectOf = (thread: OrchestrationV2AppThread) =>
    projects.get(thread.projectId).pipe(Effect.orElseSucceed(() => Option.none()));
  const workspaceRootOf = (
    thread: OrchestrationV2AppThread,
    project: Option.Option<ProjectStore.ProjectRow>,
  ) => thread.worktreePath ?? (Option.isSome(project) ? project.value.workspaceRoot : null);

  /** What the page lists after `$`: the skills the owner's composer offers in this folder. */
  const skills = Effect.fn("GuestShareService.skills")(function* (token: string) {
    const { thread } = yield* actions.authorizeAction(token);
    const cwd = workspaceRootOf(thread, yield* projectOf(thread));
    const instanceId = thread.providerInstanceId;
    const providers = yield* cwd === null
      ? providerRegistry.getProviders
      : providerRegistry.refreshWorkspaceSnapshot({ instanceId, cwd });
    const provider = providers.find((candidate) => candidate.instanceId === instanceId);
    const offered =
      provider?.workspaceSnapshots?.find((snapshot) => snapshot.cwd === cwd)?.skills ??
      provider?.skills ??
      [];
    return {
      skills: offered
        .filter((skill) => skill.enabled && skill.userInvocable !== false)
        .map(({ name, displayName, shortDescription, description, scope }) => ({
          name,
          ...(displayName === undefined ? {} : { displayName }),
          ...(shortDescription === undefined && description === undefined
            ? {}
            : { description: shortDescription ?? description }),
          ...(scope === undefined ? {} : { scope }),
        })),
    };
  });

  const endsShareFor = (shareId: GuestShareId) => (event: OrchestrationV2DomainEvent) => {
    if (event.type === "thread.archived" || event.type === "thread.deleted") return true;
    const updated = threadOf(event);
    return updated !== null && updated.guestShare?.id !== shareId;
  };

  /** Completes once the token no longer opens its share, so open reads end with it. */
  const untilRevoked = (token: string) =>
    authorize(token).pipe(Effect.repeat(Schedule.spaced(ACCESS_RECHECK_INTERVAL)), Effect.ignore);

  /**
   * The thread as the owner's thread subscription sends it: a bounded snapshot, then the same
   * wire events, batched the same way. Only the share's own state is added.
   */
  const stream = Effect.fn("GuestShareService.stream")(function* (token: string) {
    const { thread, share } = yield* authorize(token);
    const snapshot = yield* orchestrator
      .getThreadSnapshotWindow(thread.id, {
        rowLimit: THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
        userTurnLimit: THREAD_HISTORY_PAGE_POLICY.maxUserTurns,
        pruneOffWindowMessages: true,
      })
      .pipe(Effect.mapError(() => inactive));
    // The share can end between authorize and this read; the live tail starts after it.
    if (
      snapshot.projection.thread.guestShare?.id !== share.id ||
      snapshot.projection.thread.archivedAt !== null ||
      snapshot.projection.thread.deletedAt !== null
    ) {
      return yield* inactive;
    }
    // Read once; a provider, project or machine renamed mid-share shows after the guest reconnects.
    const providers = yield* providerRegistry.getProviders;
    const project = yield* projectOf(thread);
    const workspaceRoot = workspaceRootOf(thread, project);
    const machineName = (yield* serverEnvironment.getDescriptor).label;
    const location = {
      ...(Option.isSome(project) ? { projectName: project.value.title } : {}),
      ...(workspaceRoot === null ? {} : { workspaceRoot }),
      ...(HOST_ADDRESS.test(machineName) ? {} : { machineName }),
    };
    const viewOf = (current: OrchestrationV2AppThread) =>
      guestShareView(current, guestThreadModel(current.modelSelection, providers), location);
    const initialView = viewOf(snapshot.projection.thread);
    if (initialView === null) return yield* inactive;
    observe?.("guestWindow", snapshot.projection.visibleTurnItems);
    // Changing what a link allows makes a new link, so its level holds for the whole stream.
    const access = guestShareAccess(share);

    const ended: GuestStreamEvent = { type: "ended" };
    const endsShare = endsShareFor(share.id);
    let current = snapshot.projection.thread;
    const liveThreadItems: Stream.Stream<OrchestrationV2ThreadStreamItem> = orchestrator
      .streamStoredEventsFrom({ threadId: thread.id, afterSequence: snapshot.snapshotSequence })
      .pipe(
        Stream.map(threadStreamEventItem),
        // Ending the source here flushes what the coalescer holds, so `ended` is not held back.
        Stream.takeUntil((item) => endsShare(item.event)),
        coalesceThreadLiveStream,
        Stream.filter(
          (item): item is Extract<OrchestrationV2ThreadStreamItem, { readonly kind: "event" }> =>
            item.kind === "event",
        ),
        Stream.map((item): OrchestrationV2ThreadStreamItem | null => {
          if (endsShare(item.event)) return item;
          current = threadOf(item.event) ?? current;
          const event = guestEvent(item.event, access, current);
          return event === null ? null : { ...item, event };
        }),
        Stream.filter((item) => item !== null),
        // A failed read closes the response without `ended`: the browser reconnects, and
        // `authorize` decides whether the link still works.
        Stream.catchCause(() => Stream.empty),
      );
    const untilExpiry = Effect.sleep(
      Math.max(0, Date.parse(share.expiresAt) - DateTime.toEpochMillis(yield* DateTime.now)),
    );
    // Bounded before the guest's rows are picked, so the cursor stays where the window ends even
    // when none of its rows are shown.
    const window = buildBoundedThreadProjection({
      snapshotSequence: snapshot.snapshotSequence,
      projection: projectThreadProjectionForWire(snapshot.projection),
      pruneOffWindowMessages: true,
    });
    const projection = guestProjection(window.projection, access);
    const bounded = {
      projection,
      historyCursor:
        window.historyCursor === null
          ? null
          : yield* cursors.seal(share.id, window.historyCursor).pipe(Effect.orDie),
      hasMoreHistory: window.hasMoreHistory,
      latestLocalTurnOrdinal: computeLatestLocalTurnOrdinal(projection.turnItems),
    };
    const openingSnapshot: OrchestrationV2ThreadStreamItem = {
      kind: "snapshot",
      snapshotSequence: snapshot.snapshotSequence,
      ...boundedSnapshotResponseFields({
        bounded,
        compactTurnItems: true,
        dedupeBodies: true,
        compactIds: true,
        compactItemBodies: true,
      }),
    };
    const withWireEncoding = <E, R>(items: Stream.Stream<OrchestrationV2ThreadStreamItem, E, R>) =>
      Stream.suspend(() =>
        withLiveTextDeltas(items).pipe(
          Stream.map(compactThreadStreamItemForWire),
          Stream.map(makeLiveBodyDeduper()),
        ),
      );
    const live: Stream.Stream<GuestStreamEvent> = Stream.succeed(openingSnapshot).pipe(
      Stream.concat(liveThreadItems),
      withWireEncoding,
      // `openingSnapshot` is emitted in `opening` below; passing it through here seeds delta/dedupe state.
      Stream.drop(1),
      Stream.map((item): ReadonlyArray<GuestStreamEvent> => {
        if (item.kind === "event") {
          if (endsShare(item.event)) return [ended];
          const updated = threadOf(item.event);
          const view = updated === null ? null : viewOf(updated);
          if (view !== null) {
            return [
              { type: "thread", item },
              { type: "view", view },
            ];
          }
        }
        return [{ type: "thread", item }];
      }),
      Stream.flattenIterable,
    );
    const opening: ReadonlyArray<GuestStreamEvent> = [
      { type: "view", view: initialView },
      { type: "thread", item: openingSnapshot },
    ];
    const events = Stream.fromIterable(opening).pipe(
      Stream.concat(
        Stream.merge(live, Stream.fromEffect(Effect.as(untilExpiry, ended)), {
          haltStrategy: "either",
        }),
      ),
      Stream.takeUntil((event) => event.type === "ended"),
      // Turning sharing or the relay off closes it quietly, so turning it back on lets the guest
      // back in. Closing and expiry end it above, with `ended`.
      Stream.interruptWhen(
        guestRelay.allowed.pipe(
          Effect.repeat({
            schedule: Schedule.spaced(ACCESS_RECHECK_INTERVAL),
            until: (allowed) => !allowed,
          }),
        ),
      ),
    );
    // Counted when the stream runs, so a response whose body never runs (HEAD) is no viewer.
    return Stream.unwrap(Effect.as(viewers.view(thread.id), events));
  });

  const unavailable = new GuestShareAccessError({ reason: "unavailable" });

  /** An item the shared thread's timeline shows. One the owner rolled back is not. */
  const threadItem = Effect.fn("GuestShareService.threadItem")(function* (
    token: string,
    itemId: string,
  ) {
    const { thread, share } = yield* authorize(token);
    const page = yield* orchestrator
      .getTimelinePage(thread.id, { itemId: TurnItemId.make(itemId), limit: 1 })
      .pipe(Effect.mapError(() => unavailable));
    const item = page.items[0]?.item;
    return item === undefined || !isShownToGuest(item, guestShareAccess(share), thread)
      ? yield* unavailable
      : { thread, share, item };
  });

  const render = Effect.fn("GuestShareService.render")(function* (token: string, itemId: string) {
    const { item } = yield* threadItem(token, itemId);
    if (item.type !== "dynamic_tool") return yield* unavailable;
    const reference = htmlRenderFromToolItem(item);
    const [attachmentId] = threadHtmlRenderAttachmentIds(item.threadId, [item]);
    const path =
      attachmentId === undefined
        ? null
        : resolveAttachmentPathById({ attachmentsDir, attachmentId });
    if (reference === undefined || path === null) return yield* unavailable;
    return { path, title: reference.title };
  });

  const item = Effect.fn("GuestShareService.item")(function* (token: string, itemId: string) {
    const { item, share } = yield* threadItem(token, itemId);
    if (isToolOutputExpired(item)) return yield* unavailable;
    const detail = projectTurnItemForDetail(guestItem(item, guestShareAccess(share)));
    observe?.("guestDetail", [detail]);
    return { item: detail };
  });

  const history = Effect.fn("GuestShareService.history")(function* (token: string, cursor: string) {
    const { thread, share } = yield* authorize(token);
    const position = yield* cursors.open(share.id, cursor).pipe(Effect.orDie);
    if (Option.isNone(position)) return yield* unavailable;
    const page = yield* orchestrator
      .getThreadHistoryPage(thread.id, position.value)
      .pipe(Effect.mapError(() => unavailable));
    observe?.("guestHistory", page.items);
    const nextCursor =
      page.nextCursor === null
        ? null
        : yield* cursors.seal(share.id, page.nextCursor).pipe(Effect.orDie);
    return compactHistoryPageForWire({
      ...guestHistoryPage(page, guestShareAccess(share), thread),
      nextCursor,
    });
  });

  const commandOutput = Effect.fn("GuestShareService.commandOutput")(function* (
    token: string,
    itemId: string,
  ) {
    const { thread, share, item } = yield* threadItem(token, itemId);
    if (item.type !== "command_execution") return yield* unavailable;
    const afterSequence = yield* orchestrator
      .getThreadEventSequence(thread.id)
      .pipe(Effect.mapError(() => unavailable));
    // A share that ends before the cursor is read fails this check; one that ends after it ends
    // `shareEnded`.
    yield* authorize(token);
    const endsShare = endsShareFor(share.id);
    const shareEnded = orchestrator
      .streamStoredEventsFrom({ threadId: thread.id, afterSequence })
      .pipe(
        Stream.filter((stored) => endsShare(stored.event)),
        Stream.runHead,
        Effect.ignore,
      );
    const untilExpiry = Effect.sleep(
      Math.max(0, Date.parse(share.expiresAt) - DateTime.toEpochMillis(yield* DateTime.now)),
    );
    return commandOutputs.subscribe({ threadId: item.threadId, itemId: item.id }).pipe(
      Stream.map((frame) => (frame.savedOutputPath ? { ...frame, savedOutputPath: null } : frame)),
      // A lost hub stream ends the output; the row reloads it when reopened.
      Stream.catchCause(() => Stream.empty),
      Stream.interruptWhen(Effect.raceAll([shareEnded, untilExpiry, untilRevoked(token)])),
    );
  });

  const attachment = Effect.fn("GuestShareService.attachment")(function* (
    token: string,
    attachmentId: string,
  ) {
    const { thread } = yield* authorize(token);
    const found =
      (yield* orchestrator
        .getThreadRecords(thread.id, ["messages"], { messageAttachmentId: attachmentId })
        .pipe(
          Effect.map(({ messages }) =>
            messages
              .flatMap((message) => message.attachments ?? [])
              .find((candidate) => candidate.id === attachmentId),
          ),
          Effect.mapError(() => unavailable),
        )) ??
      // A fork shows its source's earlier messages, which stay in the source thread.
      (thread.forkedFrom === null
        ? undefined
        : yield* orchestrator.getTimelinePage(thread.id, { attachmentId, limit: 1 }).pipe(
            Effect.map(({ items }) =>
              items
                .flatMap(({ item }) => (item.type === "user_message" ? item.attachments : []))
                .find((candidate) => candidate.id === attachmentId),
            ),
            Effect.mapError(() => unavailable),
          ));
    const path =
      found === undefined ? null : resolveAttachmentPath({ attachmentsDir, attachment: found });
    if (found === undefined || path === null) return yield* unavailable;
    const exists = yield* fileSystem.exists(path).pipe(Effect.orElseSucceed(() => false));
    return exists ? { path, attachment: found } : yield* unavailable;
  });

  const media = Effect.fn("GuestShareService.media")(function* (
    token: string,
    itemId: string,
    path: string,
  ) {
    const { item } = yield* threadItem(token, itemId);
    if (item.type !== "assistant_message") return yield* unavailable;
    const { chatMarkdownImageSources } = yield* Effect.promise(
      () => import("@supaterm/shared/markdownPipeline"),
    );
    const mimeType = replyImageType(chatMarkdownImageSources(item.text), path);
    if (mimeType === null) return yield* unavailable;
    // The bytes must be the image the name says, as for a guest's own upload.
    const header = yield* fileSystem.open(path, { flag: "r" }).pipe(
      Effect.flatMap((file) => file.readAlloc(GUEST_UPLOAD_HEADER_BYTES)),
      Effect.scoped,
      Effect.mapError(() => unavailable),
    );
    if (Option.isNone(header) || !matchesImageSignature(mimeType, header.value)) {
      return yield* unavailable;
    }
    return { path, mimeType };
  });

  return GuestShareService.of({
    create,
    checkSender,
    stop: actions.stop,
    respond: actions.respond,
    holdQuestion: actions.holdQuestion,
    cancel: actions.cancel,
    skills,
    submit,
    stream,
    render,
    item,
    history,
    commandOutput,
    attachment,
    media,
  });
});

export const layer = Layer.effect(GuestShareService, make).pipe(Layer.provide(ThreadViewers.layer));
