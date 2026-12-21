import {
  type CommandId,
  GUEST_REQUEST_NODE_DEPTH,
  type GuestHoldRequest,
  guestRequestAction,
  type GuestRespondRequest,
  guestShareAccess,
  type GuestShareId,
  type GuestStopRequest,
  type NodeId,
  type OrchestrationV2ExecutionNode,
  type ThreadGuestShare,
  type ThreadId,
} from "@supaterm/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { GuestDispatch } from "../orchestration-v2/GuestDispatch.ts";
import type * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type { GuestSession } from "./guestCredentials.ts";
import type { GuestShareAccessError } from "./GuestShareService.ts";
import type { GuestVoice } from "./GuestVoice.ts";

const ACTION_BURST = 6;
const ACTION_REFILL_MS = 10_000;

/**
 * What a guest does beyond sending a message: dictate, stop the run and answer the agent. Kept
 * apart from GuestShareService so that file stays close to upstream's.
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
    session: GuestSession,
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
    session: GuestSession,
    audio: Uint8Array,
  ) {
    const { share } = yield* authorize(session);
    yield* spendAllowance(share.id);
    return yield* voice
      .transcribe(audio)
      .pipe(Effect.mapError((cause) => refuse("voice_unavailable", cause)));
  });

  /**
   * The session's thread and share, for an action only a link that lets its guest send allows.
   * Each such action spends the link's allowance.
   */
  const authorizeSender = Effect.fn("GuestShareService.authorizeSender")(function* (
    session: GuestSession,
    shareId: GuestShareId,
  ) {
    const { thread, share } = yield* authorize(session);
    if (shareId !== share.id) return yield* refuse("stale_page");
    if (guestShareAccess(share) !== "send") {
      return yield* unavailable;
    }
    yield* spendAllowance(share.id);
    return { thread, share };
  });

  const stop = Effect.fn("GuestShareService.stop")(function* (
    session: GuestSession,
    request: GuestStopRequest,
  ) {
    const { thread, share } = yield* authorizeSender(session, request.shareId);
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
    session: GuestSession,
    request: GuestRespondRequest,
  ) {
    const { thread, share } = yield* authorizeSender(session, request.shareId);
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
    session: GuestSession,
    request: GuestHoldRequest,
  ) {
    const { thread, share } = yield* authorizeSender(session, request.shareId);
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

  return { spendAllowance, transcribe, stop, respond, holdQuestion };
}
