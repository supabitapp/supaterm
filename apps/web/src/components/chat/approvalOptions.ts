import type { ProviderApprovalOption } from "@supaterm/contracts/providerPolicy";
import { msg } from "gt-react";

import type { MessageResolver, Unresolved } from "~/i18n/messages";

export const DEFAULT_APPROVAL_OPTIONS = [
  {
    decision: "cancel",
    label: msg({ context: "verb, response to an approval request" })`Cancel`,
  },
  {
    decision: "decline",
    label: msg({ context: "verb, response to an approval request" })`Decline`,
  },
  { decision: "acceptForSession", label: msg("Always allow this session") },
  {
    decision: "accept",
    label: msg({ context: "verb, response to an approval request" })`Approve`,
  },
] satisfies ReadonlyArray<Unresolved<ProviderApprovalOption>>;

const ONE_TIME_DECISIONS = ["decline", "accept"] as const;

/**
 * Decline and Approve alone, each answering this one request and nothing after it. A provider's
 * own option is kept only when it carries no scope, so its label cannot promise more than that.
 */
export function oneTimeApprovalOptions(
  options: ReadonlyArray<ProviderApprovalOption> | undefined,
  resolve: MessageResolver,
): ReadonlyArray<ProviderApprovalOption> {
  return ONE_TIME_DECISIONS.flatMap((decision) => {
    const provided = options?.find(
      (option) => option.decision === decision && option.scope === undefined,
    );
    if (provided) return [provided];
    return DEFAULT_APPROVAL_OPTIONS.flatMap((option) =>
      option.decision === decision ? [{ decision, label: resolve(option.label) }] : [],
    );
  });
}
