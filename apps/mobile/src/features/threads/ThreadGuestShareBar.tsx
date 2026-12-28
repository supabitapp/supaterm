import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { GUEST_ACCESS_COPY } from "@supaterm/client-runtime/state/guest-share";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { GuestShareId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { guestShareAccess, type ThreadGuestShare } from "@supaterm/contracts/guestShare";
import * as Atom from "effect/reactivity/Atom";
import { useNavigation } from "@react-navigation/native";
import { type M, useMessages, msg, useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { useDeadlinePassed } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useGuestLinkPause, useGuestShareLevels } from "./useCanShareWithGuest";

const NO_GUEST_SHARE_ATOM = Atom.make<ThreadGuestShare | null>(null);

function guestShareAtom(ref: ScopedThreadRef) {
  let previous: ThreadGuestShare | null = null;
  return Atom.make((get) => {
    const next =
      get(environmentThreadDetails.quietThreadAtom(ref))?.projection.thread.guestShare ?? null;
    // The thread record is replaced on unrelated updates; only share changes matter here.
    if (JSON.stringify(next) !== JSON.stringify(previous)) previous = next;
    return previous;
  });
}

export function useThreadGuestShare(threadRef: ScopedThreadRef | null): ThreadGuestShare | null {
  const shareAtom = useMemo(
    () => (threadRef === null ? NO_GUEST_SHARE_ATOM : guestShareAtom(threadRef)),
    [threadRef],
  );
  return useAtomValue(shareAtom);
}

function alertOnFailure(failureTitle: string, result: AtomCommandResult<unknown, unknown>, m: M) {
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    const error = squashAtomCommandFailure(result);
    Dialog.alert(failureTitle, errorDisplayMessage(error, m) ?? m(msg("Try again.")));
  }
}

/** Asks, then ends the thread's guest link. */
export function useStopGuestSharing(onStopped?: () => void) {
  const gt = useGT();
  const m = useMessages();
  const closeGuestShare = useAtomCommand(threadEnvironment.closeGuestShare, "stop guest sharing");
  const [busy, setBusy] = useState(false);
  const stopSharing = ({ environmentId, threadId }: ScopedThreadRef, shareId: GuestShareId) =>
    Dialog.confirm({
      title: gt`Stop sharing?`,
      message: gt`The guest loses access and the link stops working.`,
      confirmText: gt`Stop sharing`,
      destructive: true,
      onConfirm: () => {
        if (busy) return;
        setBusy(true);
        void closeGuestShare({ environmentId, input: { threadId, shareId } }).then((result) => {
          setBusy(false);
          if (result._tag === "Success") onStopped?.();
          alertOnFailure(gt`Could not stop sharing`, result, m);
        });
      },
    });
  return { stopSharing, busy };
}

/**
 * Owner controls for a guest link, above the composer: what it allows, which opens
 * `ThreadGuestShareSheet` to get it again, and a way to turn it off.
 */
export function ThreadGuestShareBar(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly canOperateThread: boolean;
}) {
  const { threadRef } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const share = useThreadGuestShare(threadRef);
  const levels = useGuestShareLevels(threadRef?.environmentId ?? null);
  const pause = useGuestLinkPause(threadRef?.environmentId ?? null);
  const { stopSharing, busy } = useStopGuestSharing();
  // The server keeps an expired link until the owner clears it.
  const expired = useDeadlinePassed(share ? Date.parse(share.expiresAt) : null);
  if (threadRef === null || !share) return null;

  const access = guestShareAccess(share);
  const status = expired
    ? gt`Link expired`
    : pause !== null
      ? gt`Link paused`
      : gt`Link on: ${{ access: m(GUEST_ACCESS_COPY[access].label) }}`;
  const paused = !expired && pause !== null;
  const opensSheet = !expired && pause === null && levels.includes(access);
  const disabled = busy || !props.canOperateThread;
  const stopSharing = () =>
    Dialog.confirm({
      title: gt`Turn off link?`,
      message: gt`It stops working everywhere it is open.`,
      confirmText: gt`Turn off link`,
      destructive: true,
      onConfirm: () => {
        if (disabled) return;
        setBusy(true);
        void closeGuestShare({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }).then((result) => {
          setBusy(false);
          alertOnFailure(gt`Could not turn off the link`, result, m);
        });
      },
    });

  return (
    <View
      className={cn(
        "flex-row items-center gap-2 px-4 pb-2",
        Platform.OS === "android" ? "bg-thread-canvas" : "bg-screen",
      )}
    >
      <Pressable
        accessibilityLabel={status}
        accessibilityRole={opensSheet || paused ? "button" : "text"}
        accessibilityHint={
          opensSheet ? gt`Opens the link to copy or send` : paused ? m(pause) : undefined
        }
        disabled={!opensSheet && !paused}
        onPress={() => {
          if (paused) Dialog.alert(status, m(pause ?? status));
          else navigation.navigate("ThreadGuestShare", threadRef);
        }}
        className="min-h-[44px] min-w-0 flex-1 flex-row items-center gap-2 active:opacity-70 android:min-h-[48px]"
      >
        <SymbolView
          name={opensSheet ? "link" : "iphone"}
          size={12}
          tintColorClassName="accent-foreground-muted"
        />
        <Text className="min-w-0 shrink text-xs text-foreground-muted" numberOfLines={1}>
          {status}
        </Text>
        {opensSheet ? (
          <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-subtle" />
        ) : null}
      </Pressable>
      <Button label={gt`Turn off link`} tone="text" disabled={disabled} onPress={stopSharing} />
    </View>
  );
}
