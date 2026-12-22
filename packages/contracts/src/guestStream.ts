import * as Schema from "effect/Schema";

import { GuestShareId, IsoDateTime, type NodeId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { GuestShareAccess } from "./guestShare.ts";
import {
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2RuntimeRequest,
  OrchestrationV2ThreadStreamItem,
} from "./orchestrationV2.ts";
import { ProviderDriverKind } from "./providerInstance.ts";

// This lives apart from guestShare.ts because orchestrationV2.ts imports that file.

/**
 * What the composer's model label shows; nothing else from the owner's provider settings. The
 * driver is null when the thread's provider is no longer configured.
 */
export const GuestThreadModel = Schema.Struct({
  driver: Schema.NullOr(ProviderDriverKind),
  name: TrimmedNonEmptyString,
  shortName: Schema.optional(TrimmedNonEmptyString),
  subProvider: Schema.optional(TrimmedNonEmptyString),
});
export type GuestThreadModel = typeof GuestThreadModel.Type;

export const GuestShareView = Schema.Struct({
  shareId: GuestShareId,
  title: Schema.String,
  expiresAt: IsoDateTime,
  model: GuestThreadModel,
  access: GuestShareAccess,
  /** Where the thread runs. Optional: the page can be newer than the host it opens. */
  projectName: Schema.optional(TrimmedNonEmptyString),
  machineName: Schema.optional(TrimmedNonEmptyString),
  /** The folder paths in the thread are shown relative to. */
  workspaceRoot: Schema.optional(TrimmedNonEmptyString),
  /** Set by hosts that take back a waiting message. */
  canCancel: Schema.optional(Schema.Boolean),
});
export type GuestShareView = typeof GuestShareView.Type;

/** A skill as the link page lists it: the host's file path stays on the host. */
export const GuestSkill = Schema.Struct({
  name: TrimmedNonEmptyString,
  displayName: Schema.optional(TrimmedNonEmptyString),
  description: Schema.optional(TrimmedNonEmptyString),
  scope: Schema.optional(TrimmedNonEmptyString),
});
export type GuestSkill = typeof GuestSkill.Type;
export const GuestSkills = Schema.Struct({ skills: Schema.Array(GuestSkill) });

/**
 * The shared thread as the owner's client gets it: `thread` carries the same stream items the
 * owner's thread subscription sends, starting with a snapshot on every (re)connect. `view` is the
 * share itself, sent first and again when it changes.
 */
export const GuestStreamEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("view"), view: GuestShareView }),
  Schema.Struct({ type: Schema.Literal("thread"), item: OrchestrationV2ThreadStreamItem }),
  Schema.Struct({ type: Schema.Literal("ended") }),
]);
export type GuestStreamEvent = typeof GuestStreamEvent.Type;

// Providers checked to refuse one action on a decline and nothing more. On the others a decline
// can end the run, so their requests stay the owner's to answer.
const GUEST_ANSWERABLE_DRIVERS: ReadonlySet<string> = new Set(["codex", "claudeAgent"]);

/** How far up a request's nodes `guestRequestAction` looks before it gives the owner the request. */
export const GUEST_REQUEST_NODE_DEPTH = 32;

type NodeLookup = (
  nodeId: NodeId,
) => Pick<OrchestrationV2ExecutionNode, "kind" | "parentNodeId"> | undefined;

// A subagent's approval can cover more than the one action it names, so it stays the owner's.
// A node that cannot be found counts as one.
function raisedBySubagent(nodeId: NodeId, nodeOf: NodeLookup): boolean {
  let current: NodeId | null = nodeId;
  for (let depth = 0; current !== null && depth < GUEST_REQUEST_NODE_DEPTH; depth += 1) {
    const node = nodeOf(current);
    if (node === undefined || node.kind === "subagent") return true;
    current = node.parentNodeId;
  }
  return current !== null;
}

/**
 * What a guest whose link lets it send may do with a request the agent waits on, or null when
 * the request is the owner's. Only a request the provider is waiting on live qualifies: answering
 * any other starts a turn, which a message already does. `nodeOf` reads the thread's nodes.
 */
export function guestRequestAction(
  request: Pick<
    OrchestrationV2RuntimeRequest,
    "status" | "kind" | "responseCapability" | "nativeRequestRef" | "nodeId" | "ownerOnly"
  >,
  nodeOf: NodeLookup,
): "approval" | "questions" | null {
  if (request.status !== "pending" || request.responseCapability.type !== "live") return null;
  if (request.ownerOnly === true) return null;
  const driver = request.nativeRequestRef?.driver;
  if (driver === undefined || !GUEST_ANSWERABLE_DRIVERS.has(driver)) return null;
  if (raisedBySubagent(request.nodeId, nodeOf)) return null;
  switch (request.kind) {
    case "command":
    case "file-read":
    case "file-change":
    case "permission":
      return "approval";
    case "user_input":
      return "questions";
    default:
      return null;
  }
}
