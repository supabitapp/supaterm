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
import { GuestCaller } from "./guestFront.ts";
import type { GuestShareAccessError } from "./GuestShareService.ts";
import type { GuestVoice } from "./GuestVoice.ts";

// A guest's sends, stops, answers and recordings: a burst, then one more every so often. Everyone
// on a link also shares one allowance, since a guest can become a new one by reloading.
const GUEST_ALLOWANCE = { burst: 6, refillMs: 10_000 };
const LINK_ALLOWANCE = { burst: 30, refillMs: 2_000 };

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
    token: string,
  ) => Effect.Effect<
    { readonly thread: { readonly id: ThreadId }; readonly share: ThreadGuestShare },
    GuestShareAccessError
  >;
  readonly dispatch: (
    command: Parameters<Orchestrator.OrchestratorV2["Service"]["dispatch"]>[0],
  ) => Effect.Effect<unknown, GuestShareAccessError>;
  readonly commandId: (label: string) => Effect.Effect<CommandId>;
  readonly refuse: (
    reason: "unavailable" | "too_fast" | "voice_unavailable",
    cause?: unknown,
  ) => GuestShareAccessError;
}) {
  const unavailable = refuse("unavailable");

  // Kept in memory; a restart hands everyone a full one.
  const allowances = new Map<string, { readonly left: number; readonly at: number }>();
  const spend = (
    key: string,
    { burst, refillMs }: typeof GUEST_ALLOWANCE,
    now: number,
  ): boolean => {
    const previous = allowances.get(key) ?? { left: burst, at: now };
    const left = Math.min(burst, previous.left + (now - previous.at) / refillMs);
    if (left < 1) return false;
    allowances.set(key, { left: left - 1, at: now });
    return true;
  };
  const spendAllowance = Effect.fn("GuestShareService.spendAllowance")(function* (
    shareId: GuestShareId,
  ) {
    const now = yield* Clock.currentTimeMillis;
    // One that has been quiet long enough to refill needs no entry.
    for (const [key, entry] of allowances) {
      if (now - entry.at > GUEST_ALLOWANCE.burst * GUEST_ALLOWANCE.refillMs) allowances.delete(key);
    }
    const guest = (yield* GuestCaller)?.id ?? "";
    if (!spend(`${shareId}:${guest}`, GUEST_ALLOWANCE, now) || !spend(shareId, LINK_ALLOWANCE, now))
      return yield* refuse("too_fast");
  });

  /** The link's thread and share, if it lets its guests send. */
  const authorizeSender = Effect.fn("GuestShareService.authorizeSender")(function* (token: string) {
    const live = yield* authorize(token);
    if (guestShareAccess(live.share) !== "send") return yield* unavailable;
    return live;
  });

  const authorizeAction = Effect.fn("GuestShareService.authorizeAction")(function* (token: string) {
    const live = yield* authorizeSender(token);
    yield* spendAllowance(live.share.id);
    return live;
  });

  const transcribe = Effect.fn("GuestShareService.transcribe")(function* (
    token: string,
    audio: Uint8Array,
  ) {
    yield* authorizeAction(token);
    return yield* voice
      .transcribe(audio)
      .pipe(Effect.mapError((cause) => refuse("voice_unavailable", cause)));
  });

  const stop = Effect.fn("GuestShareService.stop")(function* (
    token: string,
    request: GuestStopRequest,
  ) {
    const { thread, share } = yield* authorizeAction(token);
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
    token: string,
    request: GuestRespondRequest,
  ) {
    const { thread, share } = yield* authorizeAction(token);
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
    token: string,
    request: GuestHoldRequest,
  ) {
    const { thread, share } = yield* authorizeAction(token);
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

  return { authorizeSender, spendAllowance, transcribe, stop, respond, holdQuestion };
}
