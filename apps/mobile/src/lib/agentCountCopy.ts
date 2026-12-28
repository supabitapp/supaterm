import type { ActivityStatus } from "@supaterm/shared/mobileActivity";
import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";

export const activeAgents = (count: number) =>
  msg`${plural({ count }, { one: part`${{ count }} active agent`, other: part`${{ count }} active agents` })}`;

export const needAttention = (count: number) =>
  count === 0
    ? msg("Nothing needs attention")
    : msg`${plural({ count }, { one: part`${{ count }} needs attention`, other: part`${{ count }} need attention` })}`;

export function statusLabel(
  status: Exclude<ActivityStatus, "working" | "starting">,
  resolve: MessageResolver,
) {
  switch (status) {
    case "approval":
      return resolve(msg("Approval"));
    case "user_input":
      return resolve(msg("Input"));
    case "completed":
      return resolve(msg({ context: "thread status, turn finished" })`Ready`);
    case "failed":
      return resolve(msg("Failed"));
  }
}
