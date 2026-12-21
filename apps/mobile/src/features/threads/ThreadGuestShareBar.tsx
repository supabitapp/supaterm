import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { useNavigation } from "@react-navigation/native";
import {
  GUEST_ACCESS_COPY,
  guestMessagePreview,
  guestsHereLabel,
} from "@supaterm/client-runtime/state/guest-share";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ChatAttachment,
  type GuestShareAccess,
  guestShareAccess,
  type GuestShareGuest,
  type GuestShareId,
  type ScopedThreadRef,
  type ThreadGuestMessage,
  type ThreadGuestShare,
} from "@supaterm/contracts";
import { Atom } from "effect/reactivity";
import { type M, useMessages, msg, useGT } from "gt-react-native";
import { type ReactNode, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { useDeadlinePassed } from "../../lib/clock";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { GUEST_PENDING_BUBBLE_CLASS_NAME, GuestMessageName } from "./guestMessageStyle";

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

/** What the thread's link lets guests do right now, or null when nobody can open it. */
export function useGuestShareAccess(share: ThreadGuestShare | null): GuestShareAccess | null {
  const sendUntil = share?.sendUntil === undefined ? null : Date.parse(share.sendUntil);
  const sendEnded = useDeadlinePassed(sendUntil);
  return guestShareAccess(share, sendEnded ? Number.POSITIVE_INFINITY : 0);
}

const NOBODY: ReadonlyArray<GuestShareGuest> = [];

export function useGuestsHere(
  threadRef: ScopedThreadRef,
  shareId: GuestShareId | undefined,
): ReadonlyArray<GuestShareGuest> {
  const { data } = useEnvironmentQuery(
    shareId === undefined
      ? null
      : serverEnvironment.guestSharePresence({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId, shareId },
        }),
  );
  return data?.guests ?? NOBODY;
}

export function useStopSharing(threadRef: ScopedThreadRef) {
  const m = useMessages();
  const gt = useGT();
  const closeGuestShare = useAtomCommand(threadEnvironment.closeGuestShare, "stop guest sharing");
  const [stopping, setStopping] = useState(false);
  const stop = () =>
    Dialog.confirm({
      title: gt`Stop sharing?`,
      message: gt`Everyone using the link loses access and it stops working.`,
      confirmText: gt`Stop sharing`,
      destructive: true,
      onConfirm: () => {
        setStopping(true);
        void closeGuestShare({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }).then((result) => {
          setStopping(false);
          alertOnFailure(gt`Could not stop sharing`, result, m);
        });
      },
    });
  return { stop, stopping };
}

/**
 * Status of a shared thread, above the composer, with a way to its settings and a way to stop
 * sharing. Waiting messages show in the feed, see `ThreadGuestPendingMessage`.
 */
export function ThreadGuestShareBar(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly canOperateThread: boolean;
}) {
  const share = useThreadGuestShare(props.threadRef);
  if (props.threadRef === null || share === null) return null;
  return (
    <GuestShareStatus
      threadRef={props.threadRef}
      share={share}
      canOperateThread={props.canOperateThread}
    />
  );
}

function GuestShareStatus({
  threadRef,
  share,
  canOperateThread,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly share: ThreadGuestShare;
  readonly canOperateThread: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const navigation = useNavigation();
  const access = useGuestShareAccess(share);
  const { length: count } = useGuestsHere(threadRef, access === null ? undefined : share.id);
  const { stop, stopping } = useStopSharing(threadRef);
  const status = count === 0 ? gt`Shared` : m(guestsHereLabel(count));
  return (
    <View className="flex-row items-center gap-2 px-4 pb-2">
      <Pressable
        accessibilityRole="button"
        accessibilityHint={gt`Opens sharing settings`}
        disabled={access === null}
        hitSlop={8}
        className="min-w-0 flex-1 flex-row items-center gap-2 active:opacity-60"
        onPress={() =>
          navigation.navigate("ThreadGuestShare", {
            environmentId: threadRef.environmentId,
            threadId: threadRef.threadId,
          })
        }
      >
        <SymbolView name="person.2" size={12} tintColorClassName="accent-foreground-muted" />
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
          {access === null
            ? gt`Guest link expired`
            : `${status} · ${m(GUEST_ACCESS_COPY[access].label)}`}
        </Text>
      </Pressable>
      <Button
        label={gt`Stop sharing`}
        tone="text"
        disabled={stopping || !canOperateThread}
        onPress={stop}
      />
    </View>
  );
}

/**
 * One guest message waiting at the end of the feed until the owner sends or dismisses it. Sent
 * ones then show in the feed as user messages with the guest's name.
 */
export function ThreadGuestPendingMessage(props: {
  readonly threadRef: ScopedThreadRef;
  readonly guestName: string;
  readonly message: ThreadGuestMessage;
  readonly bubbleMaxWidth: number | `${number}%`;
  /** The feed's own attachment rendering, so the owner sees the files before Send. */
  readonly renderAttachments: (attachments: ReadonlyArray<ChatAttachment>) => ReactNode;
}) {
  const m = useMessages();
  const { threadRef, guestName, message } = props;
  const gt = useGT();
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const resolveGuestMessage = useAtomCommand(
    threadEnvironment.resolveGuestMessage,
    "resolve guest message",
  );
  // One request at a time: a second tap while the first is in flight would double-send.
  const [busy, setBusy] = useState(false);
  // A long message shows its start. The owner opens it before it can be sent, so nothing
  // reaches the agent unread.
  const [opened, setOpened] = useState(false);
  const preview = opened ? null : guestMessagePreview(message.text);

  const resolve = async (decision: "send" | "dismiss") => {
    if (busy) return;
    setBusy(true);
    const result = await resolveGuestMessage({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        guestMessageId: message.id,
        decision,
        creationSource: "mobile",
      },
    });
    setBusy(false);
    alertOnFailure(
      decision === "send" ? gt`Could not send guest message` : gt`Could not dismiss guest message`,
      result,
      m,
    );
  };

  return (
    <View className="items-end pb-5">
      <GuestMessageName name={guestName} />
      <View className={GUEST_PENDING_BUBBLE_CLASS_NAME} style={{ maxWidth: props.bubbleMaxWidth }}>
        {message.text ? (
          <Text selectable className="text-base text-foreground">
            {preview ?? message.text}
          </Text>
        ) : null}
        {props.renderAttachments(message.attachments ?? [])}
      </View>
      {canOperate ? (
        <View className="mt-1.5 flex-row gap-2">
          <Button
            label={gt`Dismiss`}
            tone="secondary"
            accessibilityLabel={gt`Dismiss message from ${{ guestName }}`}
            disabled={busy}
            onPress={() => void resolve("dismiss")}
          />
          {preview === null ? (
            <Button
              label={gt({ context: "verb, button" })`Send`}
              tone="primary"
              accessibilityLabel={gt`Send message from ${{ guestName }}`}
              disabled={busy}
              onPress={() => void resolve("send")}
            />
          ) : (
            <Button label={gt`Show all`} tone="primary" onPress={() => setOpened(true)} />
          )}
        </View>
      ) : null}
    </View>
  );
}
