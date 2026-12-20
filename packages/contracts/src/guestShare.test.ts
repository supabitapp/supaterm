import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { NodeId, ProviderSessionId } from "./baseSchemas.ts";
import { GuestRedeemRequest } from "./guestShare.ts";
import { guestRequestAction } from "./guestStream.ts";
import { ProviderDriverKind } from "./providerInstance.ts";

const isRedeem = Schema.is(GuestRedeemRequest);

describe("GuestRedeemRequest", () => {
  it("accepts a one-line name and rejects names that break the attribution line", () => {
    expect(isRedeem({ credential: "invite", name: "Maya Chen" })).toBe(true);
    for (const name of [
      "Maya\nowner",
      "Maya owner",
      "Maya owner",
      "Maya\u0007",
      "Theo\u202E (owner)",
      "Theo\u2066x",
    ]) {
      expect(isRedeem({ credential: "invite", name })).toBe(false);
    }
  });
});

describe("guestRequestAction", () => {
  const live = { type: "live" as const, providerSessionId: ProviderSessionId.make("session:1") };
  const ref = (driver: string) => ({
    driver: ProviderDriverKind.make(driver),
    nativeId: null,
    strength: "strong" as const,
  });
  const request = (
    overrides: Partial<Parameters<typeof guestRequestAction>[0]>,
  ): Parameters<typeof guestRequestAction>[0] => ({
    status: "pending",
    kind: "command",
    responseCapability: live,
    nativeRequestRef: ref("codex"),
    nodeId: NodeId.make("node:turn"),
    ...overrides,
  });
  const nodes: Record<
    string,
    { kind: "root_turn" | "tool_call" | "subagent"; parentNodeId: NodeId | null }
  > = {
    "node:turn": { kind: "root_turn", parentNodeId: null },
    "node:subagent": { kind: "subagent", parentNodeId: NodeId.make("node:turn") },
    "node:inside": { kind: "tool_call", parentNodeId: NodeId.make("node:subagent") },
  };
  const action = (candidate: Parameters<typeof guestRequestAction>[0]) =>
    guestRequestAction(candidate, (nodeId) => nodes[nodeId]);

  it("lets a guest answer one-time approvals and live questions from checked providers only", () => {
    expect(action(request({}))).toBe("approval");
    expect(action(request({ kind: "permission" }))).toBe("approval");
    expect(action(request({ kind: "user_input", nativeRequestRef: ref("claudeAgent") }))).toBe(
      "questions",
    );

    for (const owners of [
      request({ kind: "mcp-elicitation" }),
      request({ kind: "auth_refresh" }),
      request({ kind: "dynamic_tool_call" }),
      request({ status: "resolved" }),
      request({ responseCapability: { type: "message" } }),
      request({ responseCapability: { type: "not_resumable", reason: "gone" } }),
      request({ nativeRequestRef: ref("opencode") }),
      request({ nativeRequestRef: null }),
      request({ ownerOnly: true }),
      request({ nodeId: NodeId.make("node:inside") }),
      request({ nodeId: NodeId.make("node:unknown") }),
    ]) {
      expect(action(owners)).toBeNull();
    }
  });
});
