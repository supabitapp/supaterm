import { threadHandoffClosesComposer } from "@supaterm/client-runtime/state/peerLinks";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { threadLimitRecoveryOwnsSnooze } from "@supaterm/client-runtime/state/thread-execution";
import {
  canSnooze,
  effectiveSnoozed,
  pickSnoozePreset,
  resolveSnoozePresets,
} from "@supaterm/client-runtime/state/thread-snooze";
import {
  isListedThreadLineage,
  isProviderNativeSubagentThread,
} from "@supaterm/contracts/orchestrationV2";
import type { SnoozePresetSetting } from "@supaterm/contracts/settings";

import type { MessageResolver } from "../../i18n/messages";
import { resolveThreadListSnoozeGateExpiryMs } from "./threadList";

export function threadTitleDeadline(thread: EnvironmentThreadShell | null) {
  if (!thread) return null;
  const grace = resolveThreadListSnoozeGateExpiryMs(thread, {
    now: thread.latestUserMessageAt ?? "",
  });
  return grace === null ? null : grace + 1;
}

export function threadTitleActions(thread: EnvironmentThreadShell, now: string) {
  if (
    thread.archivedAt !== null ||
    !isListedThreadLineage(thread.lineage) ||
    isProviderNativeSubagentThread(thread.source) ||
    threadHandoffClosesComposer(thread.handoff)
  )
    return null;

  const snoozed = effectiveSnoozed(thread, { now });
  if (snoozed && threadLimitRecoveryOwnsSnooze(thread, Date.parse(now))) return null;
  return {
    pin: thread.pinnedAt == null ? "pinThread" : "unpinThread",
    primary: snoozed
      ? "unsnoozeThread"
      : thread.doneOverride === "done"
        ? "reopenThread"
        : "markThreadDone",
    snooze: !snoozed && canSnooze(thread, { now }),
  } as const;
}

export function threadTitleSnoozes(
  now: Date,
  presets: ReadonlyArray<SnoozePresetSetting>,
  resolve: MessageResolver,
) {
  const shown = resolveSnoozePresets(now, { presets, resolve });
  return shown.map(({ id, label, whenLabel }) => ({
    id,
    title: label,
    subtitle: whenLabel,
    pick: () => pickSnoozePreset({ id, shown, now: new Date(), presets, resolve })?.snoozedUntil,
  }));
}
