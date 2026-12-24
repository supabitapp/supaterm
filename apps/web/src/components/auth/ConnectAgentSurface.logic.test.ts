import { expect, it } from "vite-plus/test";
import { AuthMcpClientAccess } from "@supaterm/contracts/auth";

import { accessCeilingReason, approvalState } from "./ConnectAgentSurface.logic";

it("asks for a level only when no code names one, and Approve sends what the page shows", () => {
  const signedOut = {
    clientName: "Example app",
    redirectHost: "app.example.com",
    environmentHost: "environment.example.com",
  };
  const details = { ...signedOut, csrfToken: "csrf", oneClickAccess: ["read-only" as const] };

  // An expired code must fail rather than fall back to this browser's session.
  expect(approvalState({ code: " 7K2P9QXR4MZT ", access: "auto", details })).toEqual({
    _tag: "pick",
    decision: { _tag: "pairing-code", access: "auto", code: "7K2P9QXR4MZT" },
  });
  expect(approvalState({ code: "full-q8rz3nwd5ktc", access: "read-only", details })).toEqual({
    _tag: "from-code",
    access: "full-access",
    decision: { _tag: "pairing-code", access: "full-access", code: "full-q8rz3nwd5ktc" },
  });
  expect(approvalState({ code: "", access: "read-only", details })).toEqual({
    _tag: "pick",
    decision: { _tag: "browser-session", access: "read-only", csrfToken: "csrf" },
  });
  expect(approvalState({ code: "", access: "auto", details })).toEqual({
    _tag: "pick",
    decision: null,
  });
  expect(approvalState({ code: " ", access: "read-only", details: signedOut })).toEqual({
    _tag: "needs-code",
    decision: null,
  });
});

it("refuses access levels above a managed ceiling with the policy's reason", () => {
  const details = {
    runtimeModeCeiling: {
      organization: "Example Corp",
      maxRuntimeMode: "auto-accept-edits" as const,
    },
  };
  const reasons = AuthMcpClientAccess.literals.map((access) => [
    access,
    accessCeilingReason(details, access),
  ]);
  const refused = "Example Corp limits threads to Auto-accept edits.";
  expect(reasons).toEqual([
    ["read-only", undefined],
    ["approval-required", undefined],
    ["auto-accept-edits", undefined],
    ["auto", refused],
    ["full-access", refused],
  ]);
  expect(accessCeilingReason({}, "full-access")).toBeUndefined();
});
