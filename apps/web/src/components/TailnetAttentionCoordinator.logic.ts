import type { TailnetView } from "@supaterm/client-runtime/tailnet/view";

export type TailnetAttention = "sign-in" | "approval" | "stopped";

interface TailnetAttentionStep {
  readonly alerted: TailnetAttention | null;
  readonly alert: TailnetAttention | null;
}

const raise = (alerted: TailnetAttention | null, attention: TailnetAttention) => ({
  alerted: attention,
  alert: alerted === attention ? null : attention,
});

/**
 * Raises each attention state once until built-in Tailscale is healthy or off again. Starting
 * between crash retries belongs to the same episode, so a crash loop alerts once.
 */
export function stepTailnetAttention(
  alerted: TailnetAttention | null,
  kind: TailnetView["kind"],
): TailnetAttentionStep {
  switch (kind) {
    case "loading":
    case "starting":
      return { alerted, alert: null };
    case "needs-login":
      return raise(alerted, "sign-in");
    case "needs-approval":
      return raise(alerted, "approval");
    case "crashed":
      return raise(alerted, "stopped");
    case "off":
    case "unavailable":
    case "running":
      return { alerted: null, alert: null };
  }
}
