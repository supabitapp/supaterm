import {
  type ChatAttachment,
  ChatAttachmentId,
  CommandId,
  GuestId,
  type GuestJoinRequest,
  type GuestJoinResult,
  GuestMessageId,
  GuestShareCreateError,
  type GuestShareCreateInput,
  type GuestShareCreateResult,
  GuestShareId,
  type GuestShareAccess,
  type GuestSharePresence,
  type GuestShareSetAccessInput,
  type GuestShareTarget,
  guestShareAccess,
  guestRelayUrls,
  type ServerSettings as ServerSettingsType,
  type ThreadGuestShare,
  type GuestHoldRequest,
  type GuestRespondRequest,
  type GuestStopRequest,
  type GuestStreamEvent,
  type GuestSubmitRequest,
  managedCapabilityDenial,
  MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2CommandOutputFrame,
  type OrchestrationV2GetTurnItemResult,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
  type ThreadId,
  TurnItemId,
} from "@supaterm/contracts";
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
import * as Stream from "effect/Stream";

import { base64UrlEncode } from "../auth/utils.ts";
import * as HistoryReads from "../diagnostics/HistoryReads.ts";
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
import {
  buildBoundedThreadProjection,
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
  makeLiveBodyDeduper,
  projectThreadProjectionForWire,
  projectTurnItemForDetail,
  threadStreamEventItem,
} from "../orchestration-v2/WireProjection.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { makeGuestRelay } from "./GuestRelay.ts";
import { makeGuestCredentials, type GuestSession } from "./guestCredentials.ts";
import { makeGuestPresence } from "./guestPresence.ts";

import { GuestAddress } from "./GuestAddress.ts";
import { GuestVoice } from "./GuestVoice.ts";
import { makeGuestActions } from "./guestActions.ts";
import { GuestFrontAuthority } from "./guestFront.ts";
import {
  endsShareFor,
  threadOf,
  guestProjection,
  guestTimelineEvents,
  withoutFileText,
  rowWithoutFileText,
  guestShareView,
  guestThreadModel,
} from "./guestView.ts";
import {
  classifyGuestUploads,
  GUEST_UPLOAD_HEADER_BYTES,
  guestHostImageType,
  type GuestUpload,
  matchesImageSignature,
  repliesShowImage,
} from "./guestAttachments.ts";

const ID_BYTES = 16;
// Shares with no open guest stream whose sent image replies are still kept.
const SHARED_THREAD_REPLIES_LIMIT = 64;
// How soon an open read notices that its link stopped working, such as the guest address no
// longer serving the host. Closing or replacing the link ends the main stream at once.
const ACCESS_RECHECK_INTERVAL = Duration.seconds(30);

const GUEST_ACCESS_MESSAGES = {
  ...GUEST_FAILURE,
  invalid: "This guest link is not valid.",
  stale_page: "This page is for an older guest link. Reload it to continue.",
  unavailable: "This item is not available.",
  rejected: "The owner's server rejected this request.",
  empty: "Write a message or attach a file.",
  too_many_files: "Attach up to 4 files to a message.",
  too_large: "Attached files can total up to 10 MB per message.",
  voice_unavailable: "Voice input is not available right now.",
  too_fast: "That was a lot at once. Wait a few seconds and try again.",
  unsupported_file: "This file cannot be attached. Images must be PNG, JPEG, GIF, or WebP.",
  read_only: GUEST_FAILURE.readOnly,
  link_busy: GUEST_FAILURE.linkBusy,
  files_busy: GUEST_FAILURE.filesBusy,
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
      "read_only",
      "busy",
      "link_busy",
      "queue_full",
      "stale_page",
      "unavailable",
      "rejected",
      "empty",
      "too_many_files",
      "too_large",
      "unsupported_file",
      "files_busy",
      "files_full",
      "voice_unavailable",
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
    : cause === GUEST_FAILURE.readOnly
      ? "read_only"
      : cause === GUEST_FAILURE.busy
        ? "busy"
        : cause === GUEST_FAILURE.linkBusy
          ? "link_busy"
          : cause === GUEST_FAILURE.filesBusy
            ? "files_busy"
            : cause === GUEST_FAILURE.filesFull
              ? "files_full"
              : cause === GUEST_FAILURE.queueFull
                ? "queue_full"
                : "rejected";

const inactive = new GuestShareAccessError({ reason: "inactive" });
const invalid = new GuestShareAccessError({ reason: "invalid" });

export class GuestShareService extends Context.Service<
  GuestShareService,
  {
    /** Gives the thread a new link. One it already has stops working. */
    readonly create: (
      input: GuestShareCreateInput,
    ) => Effect.Effect<GuestShareCreateResult, GuestShareCreateError>;
    /** The link the thread already has, and what it lets whoever gets it do. */
    readonly link: (
      target: GuestShareTarget,
    ) => Effect.Effect<
      { readonly url: string; readonly access: GuestShareAccess | null },
      GuestShareCreateError
    >;
    /** Changes what everyone on the link may do. The link and its guests stay. */
    readonly setAccess: (
      input: GuestShareSetAccessInput,
    ) => Effect.Effect<void, GuestShareCreateError>;
    /** Who has the shared thread open, now and as it changes. */
    readonly presence: (shareId: GuestShareId) => Stream.Stream<GuestSharePresence>;
    /**
     * Lets whoever has the link in as a new guest. `relayShareId` is the share whose relay
     * endpoint carried the request.
     */
    readonly join: (
      request: GuestJoinRequest,
      relayShareId?: GuestShareId,
    ) => Effect.Effect<
      typeof GuestJoinResult.Type & { readonly shareId: GuestShareId },
      GuestShareAccessError
    >;
    /** Succeeds while the session can still open its share. */
    readonly check: (session: GuestSession) => Effect.Effect<void, GuestShareAccessError>;
    /** Turns a guest's recording into text for their draft, with the model the host uses. */
    readonly transcribe: (
      session: GuestSession,
      audio: Uint8Array,
    ) => Effect.Effect<string, GuestShareAccessError>;
    /** Interrupts the shared thread's running turn, for a guest whose link lets them send. */
    readonly stop: (
      session: GuestSession,
      request: GuestStopRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Answers a one-time approval or a question the agent waits on, for such a guest. */
    readonly respond: (
      session: GuestSession,
      request: GuestRespondRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Keeps a question from lapsing while such a guest writes its answer. */
    readonly holdQuestion: (
      session: GuestSession,
      request: GuestHoldRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Stores the guest's files as the thread's attachments and records the message with them. */
    readonly submit: (
      session: GuestSession,
      request: GuestSubmitRequest,
      uploads: ReadonlyArray<GuestUpload>,
    ) => Effect.Effect<void, GuestShareAccessError>;
    readonly stream: (
      session: GuestSession,
      options?: {
        readonly compactTurnItems?: boolean;
        readonly dedupeBodies?: boolean;
        readonly compactIds?: boolean;
        readonly textDeltas?: boolean;
        readonly compactItemBodies?: boolean;
        readonly pruneOffWindowMessages?: boolean;
      },
    ) => Effect.Effect<Stream.Stream<GuestStreamEvent>, GuestShareAccessError>;
    /** The file of an HTML render in the shared thread, and its title. */
    readonly render: (
      session: GuestSession,
      itemId: string,
    ) => Effect.Effect<{ readonly path: string; readonly title: string }, GuestShareAccessError>;
    /** One item of the shared thread, as the owner's expanded row loads it, without file diffs. */
    readonly item: (
      session: GuestSession,
      itemId: string,
    ) => Effect.Effect<OrchestrationV2GetTurnItemResult, GuestShareAccessError>;
    /** Older turns of the shared thread, as the owner's client pages them. */
    readonly history: (
      session: GuestSession,
      cursor: string,
      options?: { readonly compactItemBodies?: boolean; readonly compactIds?: boolean },
    ) => Effect.Effect<OrchestrationV2ThreadHistoryPage, GuestShareAccessError>;
    /** A command's output frames, as the owner's expanded row gets them, until the link ends. */
    readonly commandOutput: (
      session: GuestSession,
      itemId: string,
    ) => Effect.Effect<Stream.Stream<OrchestrationV2CommandOutputFrame>, GuestShareAccessError>;
    /** A file in the shared thread or one of the share's messages, never a dismissed one's. */
    readonly attachment: (
      session: GuestSession,
      attachmentId: string,
    ) => Effect.Effect<
      { readonly path: string; readonly attachment: ChatAttachment },
      GuestShareAccessError
    >;
    /** An image on the host that an agent reply the guest sees shows, and its type. */
    readonly media: (
      session: GuestSession,
      path: string,
    ) => Effect.Effect<{ readonly path: string; readonly mimeType: string }, GuestShareAccessError>;
  }
>()("supaterm/guest/GuestShareService") {}

/** A reply a guest's stream sent, with its image sources once a media request parsed them. */
interface SentReply {
  readonly text: string;
  sources?: ReadonlyArray<string>;
}

const make = Effect.gen(function* () {
  const observe = yield* HistoryReads.HistoryReads;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const commandOutputs = yield* CommandOutputHub.CommandOutputHub;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const voice = yield* GuestVoice;
  const guestAddress = yield* GuestAddress;
  const { attachmentsDir, devUrl } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const documents = yield* DocumentText.DocumentText;
  const { signInvite, signSession, verifySession, verifyInvite, keyFor } =
    yield* makeGuestCredentials;
  const guestsHere = yield* makeGuestPresence;
  const settings = serverSettings.getSettings.pipe(Effect.orElseSucceed(() => null));
  const allowed = (value: ServerSettingsType) =>
    guestRelayUrls(value, serverSettings.managedPolicy, !!devUrl);
  const policyAllows = () =>
    managedCapabilityDenial(serverSettings.managedPolicy, "remoteClients") === undefined;

  const serves = Effect.fn("GuestShareService.serves")(function* ({
    relayUrl,
    host,
  }: ThreadGuestShare) {
    const current = yield* settings;
    if (!current?.guestSharingEnabled || !policyAllows()) return false;
    return relayUrl ? allowed(current).includes(relayUrl) : yield* guestAddress.serves(host);
  });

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

  const activeShare = Effect.fn("GuestShareService.activeShare")(function* (
    target: GuestShareTarget,
    relayShareId: GuestShareId | undefined,
  ) {
    const { thread } = yield* orchestrator
      .getThreadRecords(target.threadId, [])
      .pipe(Effect.mapError(() => inactive));
    const share = thread.guestShare;
    const access = guestShareAccess(share, DateTime.toEpochMillis(yield* DateTime.now));
    // Set for a request; the rechecks an open read runs later have none.
    const front = yield* GuestFrontAuthority;
    if (
      !share ||
      access === null ||
      share.id !== target.shareId ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      (front !== undefined && front !== share.host) ||
      relayShareId !== (share.relayUrl === undefined ? undefined : share.id) ||
      !(yield* serves(share))
    ) {
      return yield* inactive;
    }
    return { thread, share, access };
  });

  const authorize = Effect.fn("GuestShareService.authorize")(function* (session: GuestSession) {
    const claims = yield* verifySession(session.token);
    if (!claims) return yield* invalid;
    return { ...(yield* activeShare(claims, session.relayShareId)), guest: claims.guest };
  });

  const newId = random.randomBytes(ID_BYTES).pipe(Effect.map(base64UrlEncode));

  const join = Effect.fn("GuestShareService.join")(function* (
    request: GuestJoinRequest,
    relayShareId?: GuestShareId,
  ) {
    const invited = yield* verifyInvite(request.credential).pipe(Effect.mapError(() => inactive));
    if (!invited) return yield* invalid;
    yield* activeShare(invited, relayShareId);
    const guest = { id: GuestId.make(yield* newId), name: request.name };
    return {
      session: yield* signSession({ kind: "session", ...invited, guest }),
      shareId: invited.shareId,
    };
  });

  const actions = makeGuestActions({
    orchestrator,
    voice,
    authorize,
    dispatch: dispatchGuestCommand,
    commandId,
    refuse: (reason, cause) =>
      new GuestShareAccessError({ reason, ...(cause === undefined ? {} : { cause }) }),
  });

  const check = Effect.fn("GuestShareService.check")(function* (session: GuestSession) {
    yield* authorize(session);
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
   * Checks the files and stores them as the thread's attachments, so a message can wait longer
   * than the day the pending-upload sweep allows. Send uses them as they are; dismissing the
   * message or ending the share deletes them.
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
    session: GuestSession,
    request: GuestSubmitRequest,
    uploads: ReadonlyArray<GuestUpload>,
  ) {
    const { thread, share, guest, access } = yield* authorize(session);
    if (request.shareId !== share.id) {
      return yield* new GuestShareAccessError({ reason: "stale_page" });
    }
    if (request.text === "" && uploads.length === 0) {
      return yield* new GuestShareAccessError({ reason: "empty" });
    }
    if (access === "view") return yield* new GuestShareAccessError({ reason: "read_only" });
    yield* actions.spendAllowance(share.id, guest.id);
    // Ids derived from the page's own id make a repeated send the same command, which runs once.
    const submission =
      request.submissionId === undefined
        ? yield* random.uuidV4().pipe(Effect.orDie)
        : `${share.id}:${guest.id}:${request.submissionId}`;
    const guestMessageId = GuestMessageId.make(submission);
    if (share.messages.some((message) => message.id === guestMessageId)) return;
    const attachments = yield* storeUploads(thread.id, uploads);
    // A second copy of one send replays the first: the message has the first copy's files.
    const dropReplayedFiles = (result: { readonly replayed?: true }) =>
      result.replayed === true ? removeStored(attachments) : Effect.void;
    if (access === "send") {
      // The command the owner's Send dispatches, carrying the guest's words itself.
      const sendCommandId = CommandId.make(`server:guest-share:send:${submission}`);
      return yield* dispatchGuestCommand({
        type: "message.dispatch",
        commandId: sendCommandId,
        threadId: thread.id,
        messageId: MessageId.make(sendCommandId),
        guestMessageId,
        text: request.text,
        attachments,
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      }).pipe(
        Effect.provideService(GuestDispatch, { shareId: share.id, guest }),
        Effect.onError(() => removeStored(attachments)),
        Effect.flatMap(dropReplayedFiles),
      );
    }
    yield* dispatchGuestCommand({
      type: "thread.guest-message.submit",
      commandId: CommandId.make(`server:guest-share:submit:${submission}`),
      threadId: thread.id,
      shareId: share.id,
      guest,
      guestMessageId,
      text: request.text,
      ...(attachments.length === 0 ? {} : { attachments }),
    }).pipe(
      Effect.onError(() => removeStored(attachments)),
      Effect.flatMap(dropReplayedFiles),
    );
  });

  /** Completes once the session no longer opens its share, so open reads end with it. */
  const untilRevoked = (session: GuestSession) =>
    authorize(session).pipe(Effect.repeat(Schedule.spaced(ACCESS_RECHECK_INTERVAL)), Effect.ignore);

  // The image replies each share's guest stream has sent, in its opening snapshot or live, so an
  // image loads while the guest's page can show its reply, inherited ones included. Keyed by
  // share, so a new link on the thread starts empty. A share with an open stream keeps its
  // record; past the limit, closed ones are dropped.
  const sentImageReplies = new Map<
    GuestShareId,
    { openStreams: number; readonly replies: Map<string, SentReply> }
  >();
  const sentRecord = (shareId: GuestShareId) => {
    let record = sentImageReplies.get(shareId);
    if (record === undefined) {
      record = { openStreams: 0, replies: new Map() };
      sentImageReplies.set(shareId, record);
      for (const [id, other] of sentImageReplies) {
        if (sentImageReplies.size <= SHARED_THREAD_REPLIES_LIMIT) break;
        if (other.openStreams === 0 && id !== shareId) sentImageReplies.delete(id);
      }
    }
    return record;
  };
  const rememberSent = (shareId: GuestShareId, items: Iterable<OrchestrationV2TurnItem>) => {
    for (const item of items) {
      if (item.type !== "assistant_message") continue;
      const key = `${item.threadId}\u0000${item.id}`;
      // Only replies with image syntax can show an image. One edited to drop its images stops
      // allowing them.
      if (item.text.includes("![") || /<img/i.test(item.text)) {
        sentRecord(shareId).replies.set(key, { text: item.text });
      } else {
        sentImageReplies.get(shareId)?.replies.delete(key);
      }
    }
  };

  /**
   * The thread as the owner's thread subscription sends it: a bounded snapshot, then the same
   * wire events, batched the same way. Only the share's own state is added.
   */
  const stream = Effect.fn("GuestShareService.stream")(function* (
    session: GuestSession,
    options?: {
      readonly compactTurnItems?: boolean;
      readonly dedupeBodies?: boolean;
      readonly compactIds?: boolean;
      readonly textDeltas?: boolean;
      readonly compactItemBodies?: boolean;
      readonly pruneOffWindowMessages?: boolean;
    },
  ) {
    const { thread, share, guest } = yield* authorize(session);
    const dedupeBodies = options?.dedupeBodies === true;
    const textDeltas = options?.textDeltas === true;
    const compactItemBodies = options?.compactItemBodies === true;
    const pruneOffWindowMessages = options?.pruneOffWindowMessages === true;
    const snapshot = yield* orchestrator
      .getThreadSnapshotWindow(thread.id, {
        rowLimit: THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
        userTurnLimit: THREAD_HISTORY_PAGE_POLICY.maxUserTurns,
        pruneOffWindowMessages,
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
    // Read once; a provider configured mid-share shows after the guest reconnects.
    const providers = yield* providerRegistry.getProviders;
    const voiceReady = yield* voice.ready;
    const viewOf = (current: OrchestrationV2AppThread) =>
      guestShareView(
        current,
        guest,
        guestThreadModel(current.modelSelection, providers),
        voiceReady,
      );
    const initialView = viewOf(snapshot.projection.thread);
    if (initialView === null) return yield* inactive;
    observe?.("guestWindow", snapshot.projection.visibleTurnItems);

    const ended: GuestStreamEvent = { type: "ended" };
    const endsShare = endsShareFor(share.id);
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
        Stream.map((item) => {
          if (endsShare(item.event)) return item;
          if (item.event.type === "turn-item.updated") rememberSent(share.id, [item.event.payload]);
          return item.event.type === "turn-item.updated"
            ? { ...item, event: { ...item.event, payload: withoutFileText(item.event.payload) } }
            : item;
        }),
        // A failed read closes the response without `ended`: the browser reconnects, and
        // `authorize` decides whether the link still works.
        Stream.catchCause(() => Stream.empty),
      );
    const bounded = buildBoundedThreadProjection({
      snapshotSequence: snapshot.snapshotSequence,
      projection: projectThreadProjectionForWire(guestProjection(snapshot.projection)),
      pruneOffWindowMessages,
    });
    const openingSnapshot: OrchestrationV2ThreadStreamItem = {
      kind: "snapshot",
      snapshotSequence: snapshot.snapshotSequence,
      ...boundedSnapshotResponseFields({
        bounded,
        compactTurnItems: options?.compactTurnItems === true,
        dedupeBodies,
        compactIds: options?.compactIds === true,
        compactItemBodies,
      }),
    };
    const withWireEncoding = <E, R>(
      items: Stream.Stream<OrchestrationV2ThreadStreamItem, E, R>,
    ) => {
      const withDeltas = textDeltas ? withLiveTextDeltas(items) : items;
      const compacted = compactItemBodies
        ? Stream.map(withDeltas, compactThreadStreamItemForWire)
        : withDeltas;
      return dedupeBodies
        ? Stream.suspend(() => Stream.map(compacted, makeLiveBodyDeduper()))
        : compacted;
    };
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
            return [{ type: "view", view }];
          }
        }
        if (item.kind === "event" && !guestTimelineEvents.has(item.event.type)) return [];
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
        Stream.merge(
          live,
          guestsHere
            .here(share.id)
            .pipe(Stream.map((guests) => ({ type: "presence" as const, count: guests.length }))),
          { haltStrategy: "left" },
        ),
      ),
      Stream.takeUntil((event) => event.type === "ended"),
      // Losing the guest address closes it quietly, so an address that comes back on the same
      // host keeps the guest in. Turning the beta off closes it the same way. Closing ends it above,
      // with `ended`.
      Stream.interruptWhen(
        serves(share).pipe(
          Effect.repeat({
            schedule: Schedule.spaced(ACCESS_RECHECK_INTERVAL),
            until: (served) => !served,
          }),
        ),
      ),
    );
    // The record is opened and counted when the stream runs, paired with its release, so a
    // response whose body never runs (HEAD) touches nothing.
    return Stream.unwrap(
      guestsHere.enter(share.id, guest).pipe(
        Effect.andThen(
          Effect.acquireRelease(
            Effect.sync(() => {
              const record = sentRecord(share.id);
              record.openStreams += 1;
              // Register before `dedupeBodies` blanks matching assistant reply text on the wire.
              rememberSent(
                share.id,
                bounded.projection.visibleTurnItems.map((row) => row.item),
              );
              return record;
            }),
            (record) =>
              Effect.sync(() => {
                record.openStreams -= 1;
              }),
          ),
        ),
        Effect.as(events),
      ),
    );
  });

  const unavailable = new GuestShareAccessError({ reason: "unavailable" });

  /** An item of the shared thread, read after the session check. */
  const threadItem = Effect.fn("GuestShareService.threadItem")(function* (
    session: GuestSession,
    itemId: string,
  ) {
    const { thread, share } = yield* authorize(session);
    const id = TurnItemId.make(itemId);
    const item =
      (yield* orchestrator
        .getTurnItem({ threadId: thread.id, itemId: id })
        .pipe(Effect.mapError(() => unavailable))) ??
      // A fork shows its source's earlier items, which stay in the source thread.
      (thread.forkedFrom === null
        ? null
        : yield* orchestrator.getTimelinePage(thread.id, { itemId: id, limit: 1 }).pipe(
            Effect.map((page) => page.items[0]?.item ?? null),
            Effect.mapError(() => unavailable),
          ));
    return item === null ? yield* unavailable : { thread, share, item };
  });

  const render = Effect.fn("GuestShareService.render")(function* (
    session: GuestSession,
    itemId: string,
  ) {
    const { item } = yield* threadItem(session, itemId);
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

  const item = Effect.fn("GuestShareService.item")(function* (
    session: GuestSession,
    itemId: string,
  ) {
    const { item } = yield* threadItem(session, itemId);
    const detail = projectTurnItemForDetail(withoutFileText(item));
    observe?.("guestDetail", [detail]);
    return { item: detail };
  });

  const history = Effect.fn("GuestShareService.history")(function* (
    session: GuestSession,
    cursor: string,
    options?: { readonly compactItemBodies?: boolean; readonly compactIds?: boolean },
  ) {
    const { thread, share } = yield* authorize(session);
    const page = yield* orchestrator
      .getThreadHistoryPage(thread.id, cursor)
      .pipe(Effect.mapError(() => unavailable));
    rememberSent(
      share.id,
      page.items.map((row) => row.item),
    );
    observe?.("guestHistory", page.items);
    const stripped = {
      ...page,
      ...(options?.compactIds ? { idTable: true as const } : {}),
      items: page.items.map(rowWithoutFileText),
    };
    return options?.compactItemBodies === true ? compactHistoryPageForWire(stripped) : stripped;
  });

  const commandOutput = Effect.fn("GuestShareService.commandOutput")(function* (
    session: GuestSession,
    itemId: string,
  ) {
    const { thread, share, item } = yield* threadItem(session, itemId);
    if (item.type !== "command_execution") return yield* unavailable;
    const afterSequence = yield* orchestrator
      .getThreadEventSequence(thread.id)
      .pipe(Effect.mapError(() => unavailable));
    // A share that ends before the cursor is read fails this check; one that ends after it ends
    // `shareEnded`.
    yield* authorize(session);
    const endsShare = endsShareFor(share.id);
    const shareEnded = orchestrator
      .streamStoredEventsFrom({ threadId: thread.id, afterSequence })
      .pipe(
        Stream.filter((stored) => endsShare(stored.event)),
        Stream.runHead,
        Effect.ignore,
      );
    return commandOutputs.subscribe({ threadId: item.threadId, itemId: item.id }).pipe(
      // A lost hub stream ends the output; the row reloads it when reopened.
      Stream.catchCause(() => Stream.empty),
      Stream.interruptWhen(Effect.raceFirst(shareEnded, untilRevoked(session))),
    );
  });

  const attachment = Effect.fn("GuestShareService.attachment")(function* (
    session: GuestSession,
    attachmentId: string,
  ) {
    const { thread, share } = yield* authorize(session);
    // A dismissed message's files are deleted with it.
    const fromShare = share.messages
      .flatMap((message) => (message.status === "dismissed" ? [] : (message.attachments ?? [])))
      .find((candidate) => candidate.id === attachmentId);
    const found =
      fromShare ??
      (yield* orchestrator.getThreadRecords(thread.id, ["messages"]).pipe(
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
    session: GuestSession,
    path: string,
  ) {
    const { share } = yield* authorize(session);
    const mimeType = guestHostImageType(path);
    if (mimeType === null) return yield* unavailable;
    const sent = [...(sentImageReplies.get(share.id)?.replies.values() ?? [])];
    if (sent.length === 0) return yield* unavailable;
    const { chatMarkdownImageSources } = yield* Effect.promise(
      () => import("@supaterm/shared/markdownPipeline"),
    );
    // Each sent reply is parsed once, on the first request that needs it.
    if (
      !repliesShowImage(
        path,
        sent,
        (reply) => (reply.sources ??= chatMarkdownImageSources(reply.text)),
      )
    ) {
      return yield* unavailable;
    }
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

  const service = {
    join,
    check,
    transcribe: actions.transcribe,
    stop: actions.stop,
    respond: actions.respond,
    holdQuestion: actions.holdQuestion,
    submit,
    stream,
    render,
    item,
    history,
    commandOutput,
    attachment,
    media,
  };
  const relay = yield* makeGuestRelay(service, allowed, keyFor);

  /** The thread's link, while it is still the one the caller means. */
  const sharedLink = Effect.fn("GuestShareService.sharedLink")(function* ({
    threadId,
    shareId,
  }: GuestShareTarget) {
    const { thread } = yield* orchestrator.getThreadRecords(threadId, []).pipe(
      // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error that carries only a reason code clients match on
      Effect.mapError(() => new GuestShareCreateError({ reason: "read_failed" })),
    );
    return thread.guestShare?.permission && thread.guestShare.id === shareId
      ? thread.guestShare
      : yield* new GuestShareCreateError({ reason: "changed" });
  });
  const linkUrl = Effect.fn("GuestShareService.linkUrl")(function* (share: ThreadGuestShare) {
    const credential = yield* signInvite(share.id);
    const origin = devUrl?.host === share.host ? devUrl.origin : `https://${share.host}`;
    return share.relayUrl && share.relayEndpointId
      ? `${origin}/v1/#${new URLSearchParams({ relay: share.relayUrl, host: share.relayEndpointId, invite: credential })}`
      : `${origin}/guest#${credential}`;
  });
  const create = Effect.fn("GuestShareService.create")(function* (input: GuestShareCreateInput) {
    if (!(yield* settings)?.guestSharingEnabled) {
      return yield* new GuestShareCreateError({ reason: "disabled" });
    }
    if (!policyAllows()) {
      return yield* new GuestShareCreateError({ reason: "policy" });
    }
    const shareId = GuestShareId.make(yield* newId);
    const relayed = input.viaRelay ? yield* relay.open(input.threadId, shareId) : undefined;
    const origin = relayed?.page ?? (yield* guestAddress.forNewLink);
    if (!origin) return yield* new GuestShareCreateError({ reason: "connect_unavailable" });
    yield* orchestrator
      .dispatch({
        type: "thread.guest-share.open",
        commandId: yield* commandId("open"),
        threadId: input.threadId,
        shareId,
        host: new URL(origin).host,
        ...(relayed ? { relay: { url: relayed.relayUrl, endpointId: relayed.endpoint } } : {}),
        access: input.access ?? "suggest",
      })
      .pipe(
        // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error that carries only a reason code clients match on
        Effect.mapError(() => new GuestShareCreateError({ reason: "thread_unavailable" })),
        Effect.onError(() => relayed?.close ?? Effect.void),
      );
    const share = yield* sharedLink({ threadId: input.threadId, shareId });
    return { url: yield* linkUrl(share), share };
  });
  const link = Effect.fn("GuestShareService.link")(function* (target: GuestShareTarget) {
    const share = yield* sharedLink(target);
    return {
      url: yield* linkUrl(share),
      access: guestShareAccess(share, DateTime.toEpochMillis(yield* DateTime.now)),
    };
  });
  const setAccess = Effect.fn("GuestShareService.setAccess")(function* ({
    threadId,
    shareId,
    access,
  }: GuestShareSetAccessInput) {
    yield* orchestrator
      .dispatch({
        type: "thread.guest-share.access.set",
        commandId: yield* commandId("access"),
        threadId,
        shareId,
        access,
      })
      .pipe(
        // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error that carries only a reason code clients match on
        Effect.mapError(() => new GuestShareCreateError({ reason: "changed" })),
      );
  });
  const presence = (shareId: GuestShareId) =>
    guestsHere.here(shareId).pipe(Stream.map((guests) => ({ guests })));

  return GuestShareService.of({ ...service, create, link, setAccess, presence });
});

export const layer = Layer.effect(GuestShareService, make);
