import { APPROVAL_DIFF_MAX_CHARS } from "@supaterm/contracts/orchestrationV2";

import { TRUNCATION_MARKER } from "../WireProjection.ts";

/** A patch an approval can carry, or undefined when there is none to show. */
export function approvalDiff(patch: string): string | undefined {
  if (patch.trim() === "") return undefined;
  if (patch.length <= APPROVAL_DIFF_MAX_CHARS) return patch;
  const end = patch.lastIndexOf("\n", APPROVAL_DIFF_MAX_CHARS);
  return patch.slice(0, end > 0 ? end : APPROVAL_DIFF_MAX_CHARS) + TRUNCATION_MARKER;
}
