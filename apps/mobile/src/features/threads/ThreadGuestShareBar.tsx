import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { GUEST_ACCESS_COPY } from "@supaterm/client-runtime/state/guest-share";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { guestShareAccess, type ScopedThreadRef, type ThreadGuestShare } from "@supaterm/contracts";
import { Atom } from "effect/reactivity";
import { useNavigation } from "@react-navigation/native";
import { type M, useMessages, msg, useGT } from "gt-react-native";
import { useEffect, useMemo, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useCanShareWithGuest } from "./useCanShareWithGuest";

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

/**
 * Owner controls for a guest link, above the composer: what it allows, which opens
 * `ThreadGuestShareSheet` to get it again, and a way to turn it off.
 */
export function ThreadGuestShareBar(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly canOperateThread: boolean;
}) {
  const m = useMessages();
  const { threadRef } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const share = useThreadGuestShare(threadRef);
  const canGetLink = useCanShareWithGuest(threadRef?.environmentId ?? null);
  const closeGuestShare = useAtomCommand(threadEnvironment.closeGuestShare, "stop guest sharing");
  const [busy, setBusy] = useState(false);
  // The server keeps an expired link until the owner clears it; the label flips when it expires.
  // Keyed by the expiry, so a replaced link (even one already expired) gets its own timer.
  const [expiredAt, setExpiredAt] = useState<string | null>(null);
  const expiresAt = share?.expiresAt;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- arms a timer that flips the share label when the guest link expires
  useEffect(() => {
    if (expiresAt === undefined) return;
    const timer = setTimeout(
      () => setExpiredAt(expiresAt),
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);
  if (threadRef === null || !share) return null;

  const expired = expiredAt === share.expiresAt;
  const status = expired
    ? gt`Link expired`
    : gt`Link on: ${{ access: m(GUEST_ACCESS_COPY[guestShareAccess(share)].label) }}`;
  const opensSheet = canGetLink && !expired;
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
        accessibilityRole={opensSheet ? "button" : "text"}
        accessibilityHint={opensSheet ? gt`Opens the link to copy or send` : undefined}
        disabled={!opensSheet}
        onPress={() => navigation.navigate("ThreadGuestShare", threadRef)}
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
