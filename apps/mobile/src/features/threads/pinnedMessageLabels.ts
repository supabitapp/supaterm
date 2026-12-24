import type { ThreadPinnedMessage } from "@supaterm/contracts/orchestrationV2";
import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

const PIN_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function pinnedMessageTitle(
  pin: ThreadPinnedMessage,
  resolve: MessageResolver = mSource,
): string {
  return pin.preview === "" ? resolve(msg("Message with attachments")) : pin.preview;
}

export function pinnedMessageCaption(
  pin: ThreadPinnedMessage,
  resolve: MessageResolver = mSource,
): string {
  const sentAt = Date.parse(pin.sentAt);
  const time = Number.isNaN(sentAt) ? "" : PIN_TIME_FORMATTER.format(sentAt);
  if (pin.role !== "user") return time;
  return time === ""
    ? resolve(msg({ context: "author of a pinned message" })`You`)
    : resolve(msg`You · ${{ time }}`);
}
