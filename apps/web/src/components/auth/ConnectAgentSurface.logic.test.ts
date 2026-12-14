import { expect, it } from "vite-plus/test";
import { AuthMcpClientAccess } from "@supaterm/contracts";

import {
  accessCeilingReason,
  approvalAccess,
  resolveApprovalDecision,
} from "./ConnectAgentSurface.logic";

it("checks a typed code even in a signed-in browser, and a level-bound code sends its level", () => {
  const signedOut = {
    clientName: "Example app",
    redirectHost: "app.example.com",
    environmentHost: "environment.example.com",
  };
  const details = { ...signedOut, csrfToken: "csrf", oneClickAccess: AuthMcpClientAccess.literals };

  // An expired code must fail rather than fall back to this browser's session.
  expect(resolveApprovalDecision({ code: " 7K2P9QXR4MZT ", access: "read-only", details })).toEqual(
    { _tag: "pairing-code", access: "read-only", code: "7K2P9QXR4MZT" },
  );
  expect(
    resolveApprovalDecision({ code: "auto-q8rz3nwd5ktc", access: "read-only", details }),
  ).toEqual({ _tag: "pairing-code", access: "auto", code: "auto-q8rz3nwd5ktc" });
  expect(resolveApprovalDecision({ code: "", access: "read-only", details })).toEqual({
    _tag: "browser-session",
    access: "read-only",
    csrfToken: "csrf",
  });
  expect(resolveApprovalDecision({ code: "", access: "read-only", details: signedOut })).toBeNull();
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

it("asks for a level only when no code has named one and the choice can matter", () => {
  const signedIn = { oneClickAccess: ["read-only" as const] };
  expect(approvalAccess("FULL-Q8RZ3NWD5KTC", signedIn)).toEqual({
    _tag: "from-code",
    access: "full-access",
  });
  expect(approvalAccess("7K2P9QXR4MZT", {})).toEqual({ _tag: "pick" });
  expect(approvalAccess("", signedIn)).toEqual({ _tag: "pick" });
  expect(approvalAccess(" ", {})).toEqual({ _tag: "needs-code" });
});
