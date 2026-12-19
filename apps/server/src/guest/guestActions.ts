import {
  type CommandId,
  GUEST_REQUEST_NODE_DEPTH,
  type GuestHoldRequest,
  guestRequestAction,
  type GuestRespondRequest,
  guestShareAccess,
  type GuestShareId,
  type GuestStopRequest,
  type GuestWithdrawRequest,
  type NodeId,
  type OrchestrationV2ExecutionNode,
  type ThreadGuestShare,
  type ThreadId,
} from "@supaterm/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { GuestDispatch } from "../orchestration-v2/GuestDispatch.ts";
import type * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type { GuestShareAccessError } from "./GuestShareService.ts";
import type { GuestVoice } from "./GuestVoice.ts";

const ACTION_BURST = 6;
const ACTION_REFILL_MS = 10_000;

/**
 * What a guest does beyond sending a message: dictate, take a message back, stop the run and
 * answer the agent. Kept apart from GuestShareService so that file stays close to upstream's.
 */
export function makeGuestActions({
  orchestrator,
  voice,
  authorize,
  dispatch,
  commandId,
  refuse,
}: {
  readonly orchestrator: Orchestrator.OrchestratorV2["Service"];
  readonly voice: GuestVoice["Service"];
  readonly authorize: (
    session: string,
  ) => Effect.Effect<
    { readonly thread: { readonly id: ThreadId }; readonly share: ThreadGuestShare },
    GuestShareAccessError
  >;
  readonly dispatch: (
    command: Parameters<Orchestrator.OrchestratorV2["Service"]["dispatch"]>[0],
  ) => Effect.Effect<unknown, GuestShareAccessError>;
  readonly commandId: (label: string) => Effect.Effect<CommandId>;
  readonly refuse: (
    reason: "unavailable" | "stale_page" | "too_fast" | "voice_unavailable",
    cause?: unknown,
  ) => GuestShareAccessError;
}) {
  const unavailable = refuse("unavailable");

  // One allowance per link for a guest's sends, stops, answers and recordings: a burst, then one
  // more every ten seconds. Kept in memory; a restart hands every link a full one.
  const allowances = new Map<GuestShareId, { readonly left: number; readonly at: number }>();
  const spendAllowance = Effect.fn("GuestShareService.spendAllowance")(function* (
    shareId: GuestShareId,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const previous = allowances.get(shareId) ?? { left: ACTION_BURST, at: now };
    const left = Math.min(ACTION_BURST, previous.left + (now - previous.at) / ACTION_REFILL_MS);
    if (left < 1) return yield* refuse("too_fast");
    // A link that has been quiet long enough to refill needs no entry.
    for (const [id, entry] of allowances) {
      if (now - entry.at > ACTION_BURST * ACTION_REFILL_MS) allowances.delete(id);
    }
    allowances.set(shareId, { left: left - 1, at: now });
  });

  const transcribe = Effect.fn("GuestShareService.transcribe")(function* (
    session: string,
    audio: Uint8Array,
  ) {
    const { share } = yield* authorize(session);
    yield* spendAllowance(share.id);
    return yield* voice
      .transcribe(audio)
      .pipe(Effect.mapError((cause) => refuse("voice_unavailable", cause)));
  });

  const withdraw = Effect.fn("GuestShareService.withdraw")(function* (
    session: string,
    request: GuestWithdrawRequest,
  ) {
    const { thread, share } = yield* authorize(session);
    if (request.shareId !== share.id) {
      return yield* refuse("stale_page");
    }
    yield* spendAllowance(share.id);
    const message = share.messages.find((candidate) => candidate.id === request.guestMessageId);
    if (message?.status === "pending") {
      return yield* dispatch({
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
    yield* dispatch({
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
    const { thread, share } = yield* authorize(session);
    if (shareId !== share.id) return yield* refuse("stale_page");
    if (guestShareAccess(share) !== "send") {
      return yield* unavailable;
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
    yield* dispatch({
      type: "run.interrupt",
      commandId: yield* commandId("stop"),
      threadId: thread.id,
      runId: request.runId,
      // The page can ask after the run ended.
      allowAlreadySettled: true,
    }).pipe(Effect.provideService(GuestDispatch, { shareId: share.id }));
  });

  // The nodes above a request, read until one settles whether a subagent raised it.
  const nodesAbove = Effect.fn("GuestShareService.nodesAbove")(function* (
    threadId: ThreadId,
    nodeId: NodeId,
  ) {
    const nodes = new Map<NodeId, OrchestrationV2ExecutionNode>();
    let current: NodeId | null = nodeId;
    while (current !== null && nodes.size < GUEST_REQUEST_NODE_DEPTH) {
      const read: { readonly nodes: ReadonlyArray<OrchestrationV2ExecutionNode> } =
        yield* orchestrator
          .getThreadRecords(threadId, ["nodes"], { nodeIds: [current] })
          .pipe(Effect.mapError(() => unavailable));
      const node = read.nodes[0];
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
      action === "approval"
        ? request.decision && { decision: request.decision }
        : request.answers && { answers: request.answers };
    if (answer === undefined) return yield* unavailable;
    yield* dispatch({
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
    yield* spendAllowance(share.id);
    if ((yield* pendingRequest(thread.id, request.requestId)) !== "questions") {
      return yield* unavailable;
    }
    yield* dispatch({
      type: "thread.user-input.auto-dismiss.pause",
      commandId: yield* commandId("hold"),
      threadId: thread.id,
      requestId: request.requestId,
    }).pipe(Effect.provideService(GuestDispatch, { shareId: share.id }));
  });

  return { spendAllowance, transcribe, withdraw, stop, respond, holdQuestion };
}
