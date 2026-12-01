import type { TailnetView } from "@supaterm/client-runtime/tailnet/view";
import { describe, expect, it } from "vite-plus/test";

import { stepTailnetAttention, type TailnetAttention } from "./TailnetAttentionCoordinator.logic";

function alertsFor(kinds: ReadonlyArray<TailnetView["kind"]>) {
  const alerts: TailnetAttention[] = [];
  let alerted: TailnetAttention | null = null;
  for (const kind of kinds) {
    const step = stepTailnetAttention(alerted, kind);
    alerted = step.alerted;
    if (step.alert !== null) alerts.push(step.alert);
  }
  return alerts;
}

describe("stepTailnetAttention", () => {
  it.each([
    ["a sign-in needed after running", ["running", "needs-login"], ["sign-in"]],
    ["a sign-in still needed at launch", ["loading", "needs-login"], ["sign-in"]],
    ["an approval needed", ["starting", "needs-approval"], ["approval"]],
    ["a crash loop, once", ["running", "crashed", "starting", "crashed"], ["stopped"]],
    ["a crash after recovering", ["crashed", "running", "crashed"], ["stopped", "stopped"]],
    ["a sign-in after a crash", ["crashed", "starting", "needs-login"], ["stopped", "sign-in"]],
    ["nothing while healthy or off", ["loading", "starting", "running", "off"], []],
    [
      "a sign-in again after turning off",
      ["needs-login", "off", "needs-login"],
      ["sign-in", "sign-in"],
    ],
  ] as const)("alerts for %s", (_, kinds, alerts) => {
    expect(alertsFor(kinds)).toEqual(alerts);
  });
});
