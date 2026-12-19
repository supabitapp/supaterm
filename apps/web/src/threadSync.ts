import type { EnvironmentThreadStatus } from "@supaterm/client-runtime/state/threads";
import { msg, mSource } from "gt-react";
import { type MessageResolver } from "./i18n/messages";

export function threadSyncLabel(
  phase: ThreadSyncPhase,
  resolve: MessageResolver = mSource,
): string {
  switch (phase) {
    case "loading":
      return resolve(msg("Loading messages..."));
    case "syncing":
      return resolve(msg("Syncing messages..."));
    case "failed":
      return resolve(msg("Could not sync messages"));
  }
}
