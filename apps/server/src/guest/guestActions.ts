import {
  type CommandId,
  GUEST_REQUEST_NODE_DEPTH,
  type GuestHoldRequest,
  guestRequestAction,
  type GuestId,
  type GuestRespondRequest,
  type GuestShareAccess,
  type GuestShareGuest,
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

const GUEST_ALLOWANCE = { burst: 6, refillMs: 10_000 };
const LINK_ALLOWANCE = { burst: 60, refillMs: 1_000 };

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
  readonly authorize: (session: GuestSession) => Effect.Effect<
    {
      readonly thread: { readonly id: ThreadId };
      readonly share: ThreadGuestShare;
      readonly guest: GuestShareGuest;
      readonly access: GuestShareAccess;
    },
    GuestShareAccessError
  >;
  readonly dispatch: (
    command: Parameters<Orchestrator.OrchestratorV2["Service"]["dispatch"]>[0],
  ) => Effect.Effect<unknown, GuestShareAccessError>;
  readonly commandId: (label: string) => Effect.Effect<CommandId>;
  readonly refuse: (
    reason: "unavailable" | "stale_page" | "too_fast" | "voice_unavailable" | "read_only",
    cause?: unknown,
  ) => GuestShareAccessError;
}) {
  const unavailable = refuse("unavailable");

  // An allowance for a guest's sends, stops, answers and recordings: a burst, then one more as
  // each refill passes. Joining again gives a guest a new one, so the link has its own above it.
  // Kept in memory; a restart hands everyone a full one.
  const allowances = new Map<
    GuestId | GuestShareId,
    { readonly left: number; readonly at: number; readonly fullAt: number }
  >();
  const spendAllowance = Effect.fn("GuestShareService.spendAllowance")(function* (
    shareId: GuestShareId,
    guestId: GuestId,
  ) {
    const now = yield* Clock.currentTimeMillis;
    // One that has been quiet long enough to refill needs no entry.
    for (const [id, entry] of allowances) {
      if (now >= entry.fullAt) allowances.delete(id);
    }
    const spent = [[guestId, GUEST_ALLOWANCE] as const, [shareId, LINK_ALLOWANCE] as const].map(
      ([id, { burst, refillMs }]) => {
        const previous = allowances.get(id) ?? { left: burst, at: now };
        const left = Math.min(burst, previous.left + (now - previous.at) / refillMs) - 1;
        return { id, left, at: now, fullAt: now + (burst - left) * refillMs };
      },
    );
    if (spent.some(({ left }) => left < 0)) return yield* refuse("too_fast");
    for (const { id, ...entry } of spent) allowances.set(id, entry);
  });

  const admit = Effect.fn("GuestShareService.admit")(function* (session: GuestSession) {
    const { share, guest, access } = yield* authorize(session);
    if (access === "view") return yield* refuse("read_only");
    yield* spendAllowance(share.id, guest.id);
  });

  const transcribe = Effect.fn("GuestShareService.transcribe")(function* (
    session: GuestSession,
    audio: Uint8Array,
  ) {
    if ((yield* authorize(session)).access === "view") return yield* refuse("read_only");
    return yield* voice
      .transcribe(audio)
      .pipe(Effect.mapError((cause) => refuse("voice_unavailable", cause)));
  });

  /**
   * The session's thread, share and guest, for an action only a link that lets its guests send
   * allows. Each such action spends the guest's allowance.
   */
  const authorizeSender = Effect.fn("GuestShareService.authorizeSender")(function* (
    session: GuestSession,
    shareId: GuestShareId,
  ) {
    const { thread, share, guest, access } = yield* authorize(session);
    if (shareId !== share.id) return yield* refuse("stale_page");
    if (access !== "send") return yield* unavailable;
    yield* spendAllowance(share.id, guest.id);
    return { thread, as: { shareId: share.id, guest } };
  });

  const stop = Effect.fn("GuestShareService.stop")(function* (
    session: GuestSession,
    request: GuestStopRequest,
  ) {
    const { thread, as } = yield* authorizeSender(session, request.shareId);
    // No `holdQueue`: the owner's queue, child threads and watches are not the guest's to stop.
    yield* dispatch({
      type: "run.interrupt",
      commandId: yield* commandId("stop"),
      threadId: thread.id,
      runId: request.runId,
      // The page can ask after the run ended.
      allowAlreadySettled: true,
    }).pipe(Effect.provideService(GuestDispatch, as));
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
    const { thread, as } = yield* authorizeSender(session, request.shareId);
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
    }).pipe(Effect.provideService(GuestDispatch, as));
  });

  const holdQuestion = Effect.fn("GuestShareService.holdQuestion")(function* (
    session: GuestSession,
    request: GuestHoldRequest,
  ) {
    const { thread, as } = yield* authorizeSender(session, request.shareId);
    if ((yield* pendingRequest(thread.id, request.requestId)) !== "questions") {
      return yield* unavailable;
    }
    yield* dispatch({
      type: "thread.user-input.auto-dismiss.pause",
      commandId: yield* commandId("hold"),
      threadId: thread.id,
      requestId: request.requestId,
    }).pipe(Effect.provideService(GuestDispatch, as));
  });

  return { admit, transcribe, stop, respond, holdQuestion };
}
