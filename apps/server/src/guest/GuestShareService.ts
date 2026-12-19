import {
  type ChatAttachment,
  ChatAttachmentId,
  CommandId,
  GUEST_SHARE_TTL_MS,
  GuestMessageId,
  GuestShareCreateError,
  type GuestShareCreateInput,
  type GuestShareCreateResult,
  type GuestShareAccess,
  GuestShareId,
  guestShareAccess,
  type GuestHoldRequest,
  type GuestRedeemRequest,
  GUEST_REQUEST_NODE_DEPTH,
  guestRequestAction,
  type GuestRespondRequest,
  type GuestStopRequest,
  type GuestStreamEvent,
  type GuestSubmitRequest,
  type GuestWithdrawRequest,
  maxGuestAccess,
  MessageId,
  type NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2CommandOutputFrame,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2GetTurnItemResult,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2TurnItem,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts";
import { chatMarkdownImageSources } from "@supaterm/shared/markdownPipeline";
import { htmlRenderFromToolItem } from "@supaterm/shared/toolOutput";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { base64UrlDecodeUtf8, base64UrlEncode, timingSafeEqualBase64Url } from "../auth/utils.ts";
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
import { buildBoundedThreadProjection } from "../orchestration-v2/threadHistoryPaging.ts";
import { coalesceThreadLiveStream } from "../orchestration-v2/ThreadLiveEventCoalescer.ts";
import { boundedSnapshotResponseFields } from "../orchestration-v2/ThreadStream.ts";
import {
  projectThreadProjectionForWire,
  projectTurnItemForDetail,
  threadStreamEventItem,
} from "../orchestration-v2/WireProjection.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { GuestAddress } from "./GuestAddress.ts";
import { GuestVoice } from "./GuestVoice.ts";
import { GuestFrontAuthority } from "./guestFront.ts";
import { guestItem } from "./guestItems.ts";
import { guestShareView, guestThreadModel } from "./guestView.ts";
import {
  classifyGuestUploads,
  GUEST_UPLOAD_HEADER_BYTES,
  guestHostImageType,
  type GuestUpload,
  matchesImageSignature,
  repliesShowImage,
} from "./guestAttachments.ts";

const SIGNING_SECRET_NAME = "guest-share-signing-key";
const SHARE_ID_BYTES = 16;
const INVITE_SIGNATURE_BYTES = 16;
const SNAPSHOT_ROW_LIMIT = 600;
const SNAPSHOT_USER_TURN_LIMIT = 20;
// Shares with no open guest stream whose sent image replies are still kept.
const SHARED_THREAD_REPLIES_LIMIT = 64;
// How soon an open read notices that its link stopped working, such as the guest address no
// longer serving the host. Closing or replacing the link ends the main stream at once.
const ACCESS_RECHECK_INTERVAL = Duration.seconds(30);
const ACTION_BURST = 6;
const ACTION_REFILL_MS = 10_000;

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
  files_busy: GUEST_FAILURE.filesBusy,
  queue_full: GUEST_FAILURE.queueFull,
} as const;

/** What a guest is told. The message comes from `reason`, never from a cause. */
export class GuestShareAccessError extends Schema.TaggedError<GuestShareAccessError>()(
  "GuestShareAccessError",
  {
    reason: Schema.Literals([
      "invalid",
      "inactive",
      "used",
      "busy",
      "queue_full",
      "stale_page",
      "unavailable",
      "rejected",
      "empty",
      "too_many_files",
      "too_large",
      "unsupported_file",
      "files_busy",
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
    : cause === GUEST_FAILURE.used
      ? "used"
      : cause === GUEST_FAILURE.busy
        ? "busy"
        : cause === GUEST_FAILURE.filesBusy || cause === GUEST_FAILURE.filesFull
          ? "files_busy"
          : cause === GUEST_FAILURE.queueFull
            ? "queue_full"
            : "rejected";

const SessionClaims = Schema.Struct({
  kind: Schema.Literal("session"),
  threadId: ThreadId,
  shareId: GuestShareId,
});
type SessionClaims = typeof SessionClaims.Type;
const decodeSessionClaims = Schema.decodeUnknownOption(Schema.fromJsonString(SessionClaims));

const inactive = new GuestShareAccessError({ reason: "inactive" });

export class GuestShareService extends Context.Service<
  GuestShareService,
  {
    readonly create: (
      input: GuestShareCreateInput,
    ) => Effect.Effect<GuestShareCreateResult, GuestShareCreateError>;
    /** Spends an invite and returns the session token for the guest's cookie. */
    readonly redeem: (
      request: GuestRedeemRequest,
    ) => Effect.Effect<
      { readonly token: string; readonly shareId: GuestShareId },
      GuestShareAccessError
    >;
    /** Succeeds while the session can still open its share. */
    readonly check: (session: string) => Effect.Effect<void, GuestShareAccessError>;
    /** Turns a guest's recording into text for their draft, with the model the host uses. */
    readonly transcribe: (
      session: string,
      audio: Uint8Array,
    ) => Effect.Effect<string, GuestShareAccessError>;
    /** Interrupts the shared thread's running turn, for a guest whose link lets it send. */
    readonly stop: (
      session: string,
      request: GuestStopRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Answers a one-time approval or a question the agent waits on, for such a guest. */
    readonly respond: (
      session: string,
      request: GuestRespondRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Takes back the guest's own message while it waits for the owner or behind running work. */
    readonly withdraw: (
      session: string,
      request: GuestWithdrawRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Keeps a question from lapsing while such a guest writes its answer. */
    readonly holdQuestion: (
      session: string,
      request: GuestHoldRequest,
    ) => Effect.Effect<void, GuestShareAccessError>;
    /** Stores the guest's files as the thread's attachments and records the message with them. */
    readonly submit: (
      session: string,
      request: GuestSubmitRequest,
      uploads: ReadonlyArray<GuestUpload>,
    ) => Effect.Effect<void, GuestShareAccessError>;
    readonly stream: (
      session: string,
      options?: {
        readonly compactTurnItems?: boolean;
        readonly dedupeBodies?: boolean;
        readonly compactIds?: boolean;
      },
    ) => Effect.Effect<Stream.Stream<GuestStreamEvent>, GuestShareAccessError>;
    /** The file of an HTML render in the shared thread, and its title. */
    readonly render: (
      session: string,
      itemId: string,
    ) => Effect.Effect<{ readonly path: string; readonly title: string }, GuestShareAccessError>;
    /** One item of the shared thread, as the owner's expanded row loads it, without file diffs. */
    readonly item: (
      session: string,
      itemId: string,
    ) => Effect.Effect<OrchestrationV2GetTurnItemResult, GuestShareAccessError>;
    /** Older turns of the shared thread, as the owner's client pages them. */
    readonly history: (
      session: string,
      cursor: string,
    ) => Effect.Effect<OrchestrationV2ThreadHistoryPage, GuestShareAccessError>;
    /** A command's output frames, as the owner's expanded row gets them, until the link ends. */
    readonly commandOutput: (
      session: string,
      itemId: string,
    ) => Effect.Effect<Stream.Stream<OrchestrationV2CommandOutputFrame>, GuestShareAccessError>;
    /** A file in the shared thread or one of the share's messages, never a dismissed one's. */
    readonly attachment: (
      session: string,
      attachmentId: string,
    ) => Effect.Effect<
      { readonly path: string; readonly attachment: ChatAttachment },
      GuestShareAccessError
    >;
    /** An image on the host that an agent reply the guest sees shows, and its type. */
    readonly media: (
      session: string,
      path: string,
    ) => Effect.Effect<{ readonly path: string; readonly mimeType: string }, GuestShareAccessError>;
  }
>()("supaterm/guest/GuestShareService") {}

/** A reply a guest's stream sent, with its image sources once a media request parsed them. */
interface SentReply {
  readonly text: string;
  sources?: ReadonlyArray<string>;
}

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

/** A guest sees that a file changed, never the text of the change, whatever its status. */
const withoutFileText = (item: OrchestrationV2TurnItem): OrchestrationV2TurnItem => {
  if (item.type !== "file_change") return guestItem(item);
  const { diffStr: _diff, oldStr: _old, newStr: _new, ...shown } = item;
  return shown;
};
const rowWithoutFileText = <Row extends { readonly item: OrchestrationV2TurnItem }>(
  row: Row,
): Row => ({ ...row, item: withoutFileText(row.item) });

const make = Effect.gen(function* () {
  const observe = yield* HistoryReads.HistoryReads;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const commandOutputs = yield* CommandOutputHub.CommandOutputHub;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const voice = yield* GuestVoice;
  const guestAddress = yield* GuestAddress;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const documents = yield* DocumentText.DocumentText;
  const signer = yield* PayloadSigner.make(SIGNING_SECRET_NAME);
  /** A truncated HMAC keeps invite links short. 128 bits is still far beyond guessing range. */
  const inviteSignature = (shareId: string) =>
    signer.sign(`guest-invite:${shareId}`).pipe(
      Effect.orDie,
      Effect.map((signature) =>
        base64UrlEncode(Buffer.from(signature, "base64url").subarray(0, INVITE_SIGNATURE_BYTES)),
      ),
    );

  // Tokens are derived from the share id, so nothing secret is stored and replacing or closing
  // the share in the thread projection revokes every token for it. An invite is
  // `<shareId>.<signature>` and the thread is looked up by share id; a session token carries
  // signed claims.
  const signInvite = (shareId: GuestShareId) =>
    inviteSignature(shareId).pipe(Effect.map((signature) => `${shareId}.${signature}`));
  const signSession = (claims: SessionClaims) => {
    const payload = base64UrlEncode(JSON.stringify(claims));
    return signer.sign(payload).pipe(
      Effect.orDie,
      Effect.map((signature) => `${payload}.${signature}`),
    );
  };
  const splitToken = (token: string) => {
    const [payload, signature, extra] = token.split(".");
    return payload && signature && extra === undefined ? { payload, signature } : null;
  };
  const verifyInvite = Effect.fn("GuestShareService.verifyInvite")(function* (token: string) {
    const parts = splitToken(token);
    if (parts === null) return Option.none<SessionClaims>();
    const expected = yield* inviteSignature(parts.payload);
    if (!timingSafeEqualBase64Url(parts.signature, expected)) {
      return Option.none<SessionClaims>();
    }
    const shareId = GuestShareId.make(parts.payload);
    const threadId = yield* orchestrator
      .findGuestShareThreadId(shareId)
      .pipe(Effect.mapError(() => inactive));
    return threadId === null
      ? Option.none<SessionClaims>()
      : Option.some<SessionClaims>({ kind: "session", threadId, shareId });
  });
  // Untraced: runs on every guest request, like the Effect.map it replaced.
  const verifySession = Effect.fnUntraced(function* (token: string) {
    const parts = splitToken(token);
    if (parts === null) return Option.none<SessionClaims>();
    if (!(yield* signer.verify(parts.payload, parts.signature).pipe(Effect.orDie))) {
      return Option.none<SessionClaims>();
    }
    return decodeSessionClaims(base64UrlDecodeUtf8(parts.payload));
  });

  // A beta: while it is off, no link opens and every guest request is refused.
  const sharingEnabled = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.guestSharingEnabled),
    Effect.orElseSucceed(() => false),
  );
  // An administrator's limit pauses a link that lets its guest do more, as the beta switch does.
  const policyAllows = (access: GuestShareAccess) => {
    const max = maxGuestAccess(serverSettings.managedPolicy);
    return max === "send" || (max === "suggest" && access === "suggest");
  };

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

  /** Checks a token against the live share: same id, not expired, and reached at its own address. */
  const authorize = Effect.fn("GuestShareService.authorize")(function* (
    token: string,
    kind: "invite" | "session",
  ) {
    const claims = yield* kind === "invite" ? verifyInvite(token) : verifySession(token);
    if (Option.isNone(claims)) {
      return yield* new GuestShareAccessError({ reason: "invalid" });
    }
    const { thread } = yield* orchestrator
      .getThreadRecords(claims.value.threadId, [])
      .pipe(Effect.mapError(() => inactive));
    const share = thread.guestShare;
    const now = yield* DateTime.now;
    // Set for a request; the rechecks an open read runs later have none.
    const front = yield* GuestFrontAuthority;
    if (
      !(yield* sharingEnabled) ||
      !share ||
      !policyAllows(guestShareAccess(share)) ||
      share.id !== claims.value.shareId ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      DateTime.toEpochMillis(now) >= Date.parse(share.expiresAt) ||
      (kind === "session" && share.guestName === null) ||
      (front !== undefined && front !== share.host) ||
      !(yield* guestAddress.serves(share.host))
    ) {
      return yield* inactive;
    }
    return { thread, share };
  });

  const create = Effect.fn("GuestShareService.create")(function* (input: GuestShareCreateInput) {
    if (!(yield* sharingEnabled)) {
      return yield* new GuestShareCreateError({ reason: "disabled" });
    }
    if (!policyAllows(input.access ?? "suggest")) {
      return yield* new GuestShareCreateError({ reason: "policy" });
    }
    const origin = yield* guestAddress.forNewLink;
    if (origin === null) {
      return yield* new GuestShareCreateError({ reason: "connect_unavailable" });
    }
    const shareId = GuestShareId.make(base64UrlEncode(yield* random.randomBytes(SHARE_ID_BYTES)));
    const now = yield* DateTime.now;
    const expiresAt = DateTime.formatIso(DateTime.add(now, { milliseconds: GUEST_SHARE_TTL_MS }));
    yield* orchestrator
      .dispatch({
        type: "thread.guest-share.open",
        commandId: yield* commandId("open"),
        threadId: input.threadId,
        shareId,
        host: new URL(origin).host,
        expiresAt,
        ...(input.access === "send" ? { access: "send" as const } : {}),
      })
      .pipe(
        // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error that carries only a reason code clients match on
        Effect.mapError(() => new GuestShareCreateError({ reason: "thread_unavailable" })),
      );
    const { thread } = yield* orchestrator.getThreadRecords(input.threadId, []).pipe(
      // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error that carries only a reason code clients match on
      Effect.mapError(() => new GuestShareCreateError({ reason: "read_failed" })),
    );
    if (!thread.guestShare || thread.guestShare.id !== shareId) {
      return yield* new GuestShareCreateError({ reason: "changed" });
    }
    const credential = yield* signInvite(shareId);
    return { url: `${origin}/guest#${credential}`, share: thread.guestShare };
  });

  const redeem = Effect.fn("GuestShareService.redeem")(function* (request: GuestRedeemRequest) {
    const { thread, share } = yield* authorize(request.credential, "invite");
    yield* dispatchGuestCommand({
      type: "thread.guest-share.redeem",
      commandId: yield* commandId("redeem"),
      threadId: thread.id,
      shareId: share.id,
      guestName: request.name,
    });
    const token = yield* signSession({ kind: "session", threadId: thread.id, shareId: share.id });
    return { token, shareId: share.id };
  });

  // One allowance per link for a guest's sends, stops, answers and recordings: a burst, then one
  // more every ten seconds. Kept in memory; a restart hands every link a full one.
  const allowances = new Map<GuestShareId, { readonly left: number; readonly at: number }>();
  const spendAllowance = Effect.fn("GuestShareService.spendAllowance")(function* (
    shareId: GuestShareId,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const previous = allowances.get(shareId) ?? { left: ACTION_BURST, at: now };
    const left = Math.min(ACTION_BURST, previous.left + (now - previous.at) / ACTION_REFILL_MS);
    if (left < 1) return yield* new GuestShareAccessError({ reason: "too_fast" });
    // A link that has been quiet long enough to refill needs no entry.
    for (const [id, entry] of allowances) {
      if (now - entry.at > ACTION_BURST * ACTION_REFILL_MS) allowances.delete(id);
    }
    allowances.set(shareId, { left: left - 1, at: now });
  });

  const check = Effect.fn("GuestShareService.check")(function* (session: string) {
    yield* authorize(session, "session");
  });

  const transcribe = Effect.fn("GuestShareService.transcribe")(function* (
    session: string,
    audio: Uint8Array,
  ) {
    const { share } = yield* authorize(session, "session");
    yield* spendAllowance(share.id);
    return yield* voice
      .transcribe(audio)
      .pipe(
        Effect.mapError(
          (cause) => new GuestShareAccessError({ reason: "voice_unavailable", cause }),
        ),
      );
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
    session: string,
    request: GuestSubmitRequest,
    uploads: ReadonlyArray<GuestUpload>,
  ) {
    const { thread, share } = yield* authorize(session, "session");
    if (request.shareId !== share.id) {
      return yield* new GuestShareAccessError({ reason: "stale_page" });
    }
    if (request.text === "" && uploads.length === 0) {
      return yield* new GuestShareAccessError({ reason: "empty" });
    }
    yield* spendAllowance(share.id);
    // Ids derived from the page's own id make a repeated send the same command, which runs once.
    const submission =
      request.submissionId === undefined
        ? yield* random.uuidV4().pipe(Effect.orDie)
        : `${share.id}:${request.submissionId}`;
    const guestMessageId = GuestMessageId.make(submission);
    if (share.messages.some((message) => message.id === guestMessageId)) return;
    const attachments = yield* storeUploads(thread.id, uploads);
    // Two copies of one send can both get here; the one that loses stored files no message has.
    const dropUnusedFiles = Effect.gen(function* () {
      if (attachments.length === 0) return;
      const current = yield* orchestrator.getThreadRecords(thread.id, []).pipe(Effect.orDie);
      const kept = current.thread.guestShare?.messages.find(
        (message) => message.id === guestMessageId,
      )?.attachments;
      const used = new Set((kept ?? []).map((attachment) => attachment.id));
      yield* removeStored(attachments.filter((attachment) => !used.has(attachment.id)));
    });
    if (guestShareAccess(share) === "send") {
      // The command the owner's Send dispatches, carrying the guest's words itself.
      const sendCommandId = CommandId.make(`server:guest-share:send:${submission}`);
      return yield* dispatchGuestCommand({
        type: "message.dispatch",
        commandId: sendCommandId,
        threadId: thread.id,
        messageId: MessageId.make(sendCommandId),
        guestMessageId,
        text: "",
        attachments,
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      }).pipe(
        Effect.provideService(GuestDispatch, {
          shareId: share.id,
          send: { guestMessageId, text: request.text },
        }),
        Effect.onError(() => removeStored(attachments)),
        Effect.andThen(dropUnusedFiles),
      );
    }
    yield* dispatchGuestCommand({
      type: "thread.guest-message.submit",
      commandId: CommandId.make(`server:guest-share:submit:${submission}`),
      threadId: thread.id,
      shareId: share.id,
      guestMessageId,
      text: request.text,
      ...(attachments.length === 0 ? {} : { attachments }),
    }).pipe(
      Effect.onError(() => removeStored(attachments)),
      Effect.andThen(dropUnusedFiles),
    );
  });

  const withdraw = Effect.fn("GuestShareService.withdraw")(function* (
    session: string,
    request: GuestWithdrawRequest,
  ) {
    const { thread, share } = yield* authorize(session, "session");
    if (request.shareId !== share.id) {
      return yield* new GuestShareAccessError({ reason: "stale_page" });
    }
    yield* spendAllowance(share.id);
    const message = share.messages.find((candidate) => candidate.id === request.guestMessageId);
    if (message?.status === "pending") {
      return yield* dispatchGuestCommand({
        type: "thread.guest-message.dismiss",
        commandId: yield* commandId("withdraw"),
        threadId: thread.id,
        guestMessageId: message.id,
      });
    }
    if (message?.status !== "sent") return yield* unavailable;
    // Sent but not started: its turn still waits in the queue, where cancelling it is the take-back.
    const { runs } = yield* orchestrator
      .getThreadRecords(thread.id, ["runs"], { runStatuses: ["queued"] })
      .pipe(Effect.mapError(() => unavailable));
    const queued = runs.filter((run) => run.status === "queued");
    const { messages } = yield* orchestrator
      .getThreadRecords(thread.id, ["messages"], {
        messageIds: queued.map((run) => run.userMessageId),
      })
      .pipe(Effect.mapError(() => unavailable));
    const own = messages.find((candidate) => {
      const guest = candidate.context?.guest;
      return guest?.shareId === share.id && guest.guestMessageId === message.id;
    });
    const run = queued.find((candidate) => candidate.userMessageId === own?.id);
    if (run === undefined) return yield* unavailable;
    yield* dispatchGuestCommand({
      type: "queued-run.cancel",
      commandId: yield* commandId("withdraw"),
      threadId: thread.id,
      runId: run.id,
    }).pipe(Effect.mapError(() => unavailable));
  });

  /** The session's thread and share, for an action only a link that lets its guest send allows. */
  const authorizeSender = Effect.fn("GuestShareService.authorizeSender")(function* (
    session: string,
    shareId: GuestShareId,
  ) {
    const { thread, share } = yield* authorize(session, "session");
    if (shareId !== share.id) return yield* new GuestShareAccessError({ reason: "stale_page" });
    if (guestShareAccess(share) !== "send") {
      return yield* new GuestShareAccessError({ reason: "unavailable" });
    }
    return { thread, share };
  });

  const stop = Effect.fn("GuestShareService.stop")(function* (
    session: string,
    request: GuestStopRequest,
  ) {
    const { thread, share } = yield* authorizeSender(session, request.shareId);
    yield* spendAllowance(share.id);
    // No `holdQueue`: the owner's queue, child threads and watches are not the guest's to stop.
    yield* dispatchGuestCommand({
      type: "run.interrupt",
      commandId: yield* commandId("stop"),
      threadId: thread.id,
      runId: request.runId,
    }).pipe(
      Effect.provideService(GuestDispatch, { shareId: share.id }),
      // The run ended first, or was never this thread's: nothing is left to stop.
      Effect.catchIf(
        (error) => error.reason === "rejected",
        () => Effect.void,
      ),
    );
  });

  const readNode = Effect.fn("GuestShareService.readNode")(function* (
    threadId: ThreadId,
    nodeId: NodeId,
  ): Effect.fn.Return<OrchestrationV2ExecutionNode | undefined, GuestShareAccessError> {
    const { nodes } = yield* orchestrator
      .getThreadRecords(threadId, ["nodes"], { nodeIds: [nodeId] })
      .pipe(Effect.mapError(() => unavailable));
    return nodes[0];
  });

  // The nodes above a request, read until one settles whether a subagent raised it.
  const nodesAbove = Effect.fn("GuestShareService.nodesAbove")(function* (
    threadId: ThreadId,
    nodeId: NodeId,
  ): Effect.fn.Return<ReadonlyMap<NodeId, OrchestrationV2ExecutionNode>, GuestShareAccessError> {
    const nodes = new Map<NodeId, OrchestrationV2ExecutionNode>();
    let current: NodeId | null = nodeId;
    while (current !== null && nodes.size < GUEST_REQUEST_NODE_DEPTH) {
      const node: OrchestrationV2ExecutionNode | undefined = yield* readNode(threadId, current);
      if (node === undefined) break;
      nodes.set(current, node);
      if (node.kind === "subagent") break;
      current = node.parentNodeId;
    }
    return nodes;
  });

  const pendingRequest = Effect.fn("GuestShareService.pendingRequest")(function* (
    threadId: ThreadId,
    requestId: GuestRespondRequest["requestId"],
  ) {
    const { runtimeRequests } = yield* orchestrator
      .getThreadRecords(threadId, ["runtimeRequests"], { runtimeRequestStatuses: ["pending"] })
      .pipe(Effect.mapError(() => unavailable));
    const request = runtimeRequests.find((candidate) => candidate.id === requestId);
    if (request === undefined) return yield* unavailable;
    const nodes = yield* nodesAbove(threadId, request.nodeId);
    const action = guestRequestAction(request, (nodeId) => nodes.get(nodeId));
    if (action === null) return yield* unavailable;
    return action;
  });

  const respond = Effect.fn("GuestShareService.respond")(function* (
    session: string,
    request: GuestRespondRequest,
  ) {
    const { thread, share } = yield* authorizeSender(session, request.shareId);
    yield* spendAllowance(share.id);
    const action = yield* pendingRequest(thread.id, request.requestId);
    const answer =
      action === "approval" && request.decision !== undefined && request.answers === undefined
        ? { decision: request.decision }
        : action === "questions" && request.answers !== undefined && request.decision === undefined
          ? { answers: request.answers }
          : null;
    if (answer === null) return yield* unavailable;
    yield* dispatchGuestCommand({
      type: "runtime-request.respond",
      commandId: yield* commandId("respond"),
      threadId: thread.id,
      requestId: request.requestId,
      ...answer,
      createdBy: "user",
      creationSource: "web",
    }).pipe(Effect.provideService(GuestDispatch, { shareId: share.id }));
  });

  const holdQuestion = Effect.fn("GuestShareService.holdQuestion")(function* (
    session: string,
    request: GuestHoldRequest,
  ) {
    const { thread, share } = yield* authorizeSender(session, request.shareId);
    if ((yield* pendingRequest(thread.id, request.requestId)) !== "questions") {
      return yield* unavailable;
    }
    yield* dispatchGuestCommand({
      type: "thread.user-input.auto-dismiss.pause",
      commandId: yield* commandId("hold"),
      threadId: thread.id,
      requestId: request.requestId,
    }).pipe(Effect.provideService(GuestDispatch, { shareId: share.id }));
  });

  const endsShareFor = (shareId: GuestShareId) => (event: OrchestrationV2DomainEvent) => {
    if (event.type === "thread.archived" || event.type === "thread.deleted") return true;
    const updated = threadOf(event);
    return updated !== null && updated.guestShare?.id !== shareId;
  };

  /** Completes once the session no longer opens its share, so open reads end with it. */
  const untilRevoked = (session: string) =>
    authorize(session, "session").pipe(
      Effect.repeat(Schedule.spaced(ACCESS_RECHECK_INTERVAL)),
      Effect.ignore,
    );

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
    session: string,
    options?: {
      readonly compactTurnItems?: boolean;
      readonly dedupeBodies?: boolean;
      readonly compactIds?: boolean;
    },
  ) {
    const { thread, share } = yield* authorize(session, "session");
    const snapshot = yield* orchestrator
      .getThreadSnapshotWindow(thread.id, {
        rowLimit: SNAPSHOT_ROW_LIMIT,
        userTurnLimit: SNAPSHOT_USER_TURN_LIMIT,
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
      guestShareView(current, guestThreadModel(current.modelSelection, providers), voiceReady);
    const initialView = viewOf(snapshot.projection.thread);
    if (initialView === null) return yield* inactive;
    observe?.("guestWindow", snapshot.projection.visibleTurnItems);

    const ended: GuestStreamEvent = { type: "ended" };
    const endsShare = endsShareFor(share.id);
    const live = orchestrator
      .streamStoredEventsFrom({ threadId: thread.id, afterSequence: snapshot.snapshotSequence })
      .pipe(
        Stream.map(threadStreamEventItem),
        // Ending the source here flushes what the coalescer holds, so `ended` is not held back.
        Stream.takeUntil((item) => endsShare(item.event)),
        coalesceThreadLiveStream,
        Stream.map((item): ReadonlyArray<GuestStreamEvent> => {
          if (item.kind !== "event") return [];
          if (endsShare(item.event)) return [ended];
          if (item.event.type === "turn-item.updated") rememberSent(share.id, [item.event.payload]);
          const shown =
            item.event.type === "turn-item.updated"
              ? { ...item, event: { ...item.event, payload: withoutFileText(item.event.payload) } }
              : item;
          const updated = threadOf(item.event);
          const view = updated === null ? null : viewOf(updated);
          return view === null
            ? [{ type: "thread", item: shown }]
            : [
                { type: "thread", item: shown },
                { type: "view", view },
              ];
        }),
        Stream.flattenIterable,
        // A failed read closes the response without `ended`: the browser reconnects, and
        // `authorize` decides whether the link still works.
        Stream.catchCause(() => Stream.empty),
      );
    const untilExpiry = Effect.sleep(
      Math.max(0, Date.parse(share.expiresAt) - DateTime.toEpochMillis(yield* DateTime.now)),
    );
    const bounded = buildBoundedThreadProjection({
      snapshotSequence: snapshot.snapshotSequence,
      projection: projectThreadProjectionForWire({
        ...snapshot.projection,
        turnItems: snapshot.projection.turnItems.map(withoutFileText),
        visibleTurnItems: snapshot.projection.visibleTurnItems.map(rowWithoutFileText),
      }),
    });
    const openingSnapshot = {
      kind: "snapshot" as const,
      snapshotSequence: snapshot.snapshotSequence,
      ...boundedSnapshotResponseFields({
        bounded,
        compactTurnItems: options?.compactTurnItems === true,
        dedupeBodies: options?.dedupeBodies === true,
        compactIds: options?.compactIds === true,
      }),
    };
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
      // Losing the guest address closes it quietly, so an address that comes back on the same
      // host keeps the guest in. Turning the beta off closes it the same way. Closing and expiry end
      // it above, with `ended`.
      Stream.interruptWhen(
        Effect.all([guestAddress.serves(share.host), sharingEnabled]).pipe(
          Effect.repeat({
            schedule: Schedule.spaced(ACCESS_RECHECK_INTERVAL),
            until: ([served, enabled]) => !served || !enabled,
          }),
        ),
      ),
    );
    // The record is opened and counted when the stream runs, paired with its release, so a
    // response whose body never runs (HEAD) touches nothing.
    return Stream.unwrap(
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
      ).pipe(Effect.as(events)),
    );
  });

  const unavailable = new GuestShareAccessError({ reason: "unavailable" });

  /** An item of the shared thread, read after the session check. */
  const threadItem = Effect.fn("GuestShareService.threadItem")(function* (
    session: string,
    itemId: string,
  ) {
    const { thread, share } = yield* authorize(session, "session");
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

  const render = Effect.fn("GuestShareService.render")(function* (session: string, itemId: string) {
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

  const item = Effect.fn("GuestShareService.item")(function* (session: string, itemId: string) {
    const { item } = yield* threadItem(session, itemId);
    const detail = projectTurnItemForDetail(withoutFileText(item));
    observe?.("guestDetail", [detail]);
    return { item: detail };
  });

  const history = Effect.fn("GuestShareService.history")(function* (
    session: string,
    cursor: string,
  ) {
    const { thread, share } = yield* authorize(session, "session");
    const page = yield* orchestrator
      .getThreadHistoryPage(thread.id, cursor)
      .pipe(Effect.mapError(() => unavailable));
    rememberSent(
      share.id,
      page.items.map((row) => row.item),
    );
    observe?.("guestHistory", page.items);
    return { ...page, items: page.items.map(rowWithoutFileText) };
  });

  const commandOutput = Effect.fn("GuestShareService.commandOutput")(function* (
    session: string,
    itemId: string,
  ) {
    const { thread, share, item } = yield* threadItem(session, itemId);
    if (item.type !== "command_execution") return yield* unavailable;
    const afterSequence = yield* orchestrator
      .getThreadEventSequence(thread.id)
      .pipe(Effect.mapError(() => unavailable));
    // A share that ends before the cursor is read fails this check; one that ends after it ends
    // `shareEnded`.
    yield* authorize(session, "session");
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
      // A lost hub stream ends the output; the row reloads it when reopened.
      Stream.catchCause(() => Stream.empty),
      Stream.interruptWhen(Effect.raceAll([shareEnded, untilExpiry, untilRevoked(session)])),
    );
  });

  const attachment = Effect.fn("GuestShareService.attachment")(function* (
    session: string,
    attachmentId: string,
  ) {
    const { thread, share } = yield* authorize(session, "session");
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

  const media = Effect.fn("GuestShareService.media")(function* (session: string, path: string) {
    const { share } = yield* authorize(session, "session");
    const mimeType = guestHostImageType(path);
    if (mimeType === null) return yield* unavailable;
    const sent = sentImageReplies.get(share.id)?.replies.values() ?? [];
    // Each sent reply is parsed once, on the first request that needs it.
    if (
      !repliesShowImage(
        path,
        [...sent],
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

  return GuestShareService.of({
    create,
    redeem,
    check,
    transcribe,
    withdraw,
    stop,
    respond,
    holdQuestion,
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

export const layer = Layer.effect(GuestShareService, make);
