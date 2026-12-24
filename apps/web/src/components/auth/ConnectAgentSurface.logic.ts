import {
  type AuthMcpApprovalDecision,
  type AuthMcpApprovalDetails,
  type AuthMcpClientAccess,
  parseMcpApprovalCode,
} from "@supaterm/contracts/auth";
import { isRuntimeModeAbove } from "@supaterm/contracts/providerPolicy";
import { managedRuntimeModeCeilingMessage } from "@supaterm/client-runtime/contract-labels";

import { mSource } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";

/** Why a managed policy keeps `access` from being granted, or undefined when it may be. */
export function accessCeilingReason(
  details: Pick<AuthMcpApprovalDetails, "runtimeModeCeiling">,
  access: AuthMcpClientAccess,
  resolve: MessageResolver = mSource,
): string | undefined {
  const ceiling = details.runtimeModeCeiling;
  return ceiling === undefined ||
    access === "read-only" ||
    !isRuntimeModeAbove(access, ceiling.maxRuntimeMode)
    ? undefined
    : managedRuntimeModeCeilingMessage(ceiling.organization, ceiling.maxRuntimeMode, resolve);
}

type ApprovalDecision = Exclude<AuthMcpApprovalDecision, { readonly _tag: "deny" }>;

export type ApprovalState =
  | {
      readonly _tag: "from-code";
      readonly access: AuthMcpClientAccess;
      readonly decision: ApprovalDecision;
    }
  | { readonly _tag: "pick"; readonly decision: ApprovalDecision | null }
  | { readonly _tag: "needs-code"; readonly decision: null };

/**
 * What the page asks and what Approve sends. A typed code is always checked as a code, even when
 * the browser's session could approve, and a level-bound code sends its own level.
 */
export function approvalState(input: {
  readonly code: string;
  readonly access: AuthMcpClientAccess;
  readonly details: AuthMcpApprovalDetails;
}): ApprovalState {
  const code = input.code.trim();
  const codeAccess = parseMcpApprovalCode(code)?.access;
  if (codeAccess !== undefined) {
    return {
      _tag: "from-code",
      access: codeAccess,
      decision: { _tag: "pairing-code", access: codeAccess, code },
    };
  }
  if (code.length > 0) {
    return { _tag: "pick", decision: { _tag: "pairing-code", access: input.access, code } };
  }
  const { csrfToken, oneClickAccess = [] } = input.details;
  if (csrfToken === undefined || oneClickAccess.length === 0)
    return { _tag: "needs-code", decision: null };
  return {
    _tag: "pick",
    decision: oneClickAccess.includes(input.access)
      ? { _tag: "browser-session", access: input.access, csrfToken }
      : null,
  };
}
