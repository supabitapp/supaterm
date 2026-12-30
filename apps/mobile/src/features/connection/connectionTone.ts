import type { RemoteClientConnectionState } from "../../lib/connection";
import { msg, mSource } from "gt-react-native";
import { type MessageResolver } from "../../i18n/messages";

export interface StatusTone {
  readonly label: string;
  readonly pillClassName: string;
  readonly textClassName: string;
}

export function connectionTone(
  state: RemoteClientConnectionState,
  resolve: MessageResolver = mSource,
): StatusTone {
  switch (state) {
    case "connected":
      return {
        label: resolve(msg({ context: "connection status" })`Connected`),
        pillClassName: "bg-adaptive-emerald-500-a12-a16",
        textClassName: "text-adaptive-emerald-700-300",
      };
    case "reconnecting":
      return {
        label: resolve(msg({ context: "connection status" })`Reconnecting`),
        pillClassName: "bg-subtle",
        textClassName: "text-foreground-secondary",
      };
    case "connecting":
      return {
        label: resolve(msg({ context: "connection status" })`Connecting`),
        pillClassName: "bg-update",
        textClassName: "text-update-foreground",
      };
    case "unsupported":
      return {
        label: resolve(msg("Client not supported")),
        pillClassName: "bg-subtle",
        textClassName: "text-foreground-secondary",
      };
    case "error":
      return {
        label: resolve(msg("Connection failed")),
        pillClassName: "bg-danger",
        textClassName: "text-danger-foreground",
      };
    case "offline":
      return {
        label: resolve(msg({ context: "connection status" })`Offline`),
        pillClassName: "bg-subtle",
        textClassName: "text-foreground-secondary",
      };
    case "available":
      return {
        label: resolve(msg({ context: "connection status" })`Available`),
        pillClassName: "bg-subtle",
        textClassName: "text-foreground-secondary",
      };
  }
}
