import { useAtomValue } from "@effect/atom-react";
import { useNavigation, usePreventRemove, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  canShareOverRelay,
  GUEST_ACCESS_COPY,
  GUEST_ROUTE_COPY,
  GUEST_SEND_WARNING,
  guestShareLevels,
  guestsHereLabel,
} from "@supaterm/client-runtime/state/guest-share";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { threadErrorText } from "@supaterm/client-runtime/state/threads";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type GuestShareAccess,
  type ScopedThreadRef,
  type ThreadGuestShare,
  type ThreadId,
} from "@supaterm/contracts";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { Platform, ScrollView, Share, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useDeadlinePassed } from "../../lib/clock";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useEnvironmentQuery } from "../../state/query";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  useGuestShareAccess,
  useGuestsHere,
  useStopSharing,
  useThreadGuestShare,
} from "./ThreadGuestShareBar";

const TITLE = msg("Share thread");
const COPY_FEEDBACK_DURATION_MS = 1200;

type GuestShareRoute = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

export function ThreadGuestShareSheet({ route }: StaticScreenProps<GuestShareRoute>) {
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { environmentId, threadId } = route.params;
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, threadId),
    [environmentId, threadId],
  );
  const share = useThreadGuestShare(threadRef);
  const [busy, setBusy] = useState(false);
  const close = () => navigation.goBack();
  usePreventRemove(busy, () => {});

  const content = (
    <ScrollView
      nestedScrollEnabled
      className="flex-1"
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerClassName="gap-5 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
    >
      <Text className="text-sm leading-normal text-foreground-secondary">
        <T>Guests see the thread as you do, including command output and the agent's reasoning.</T>
      </Text>
      {share?.permission === undefined || share === null ? (
        <NewLink threadRef={threadRef} busy={busy} onBusy={setBusy} />
      ) : (
        <LiveLink key={share.id} threadRef={threadRef} share={share} busy={busy} onBusy={setBusy} />
      )}
    </ScrollView>
  );

  if (Platform.OS === "ios") {
    return (
      <View collapsable={false} className="flex-1 bg-sheet">
        <SheetHeader
          presentation="native"
          title={m(TITLE)}
          onClose={close}
          dismissDisabled={busy}
        />
        {content}
      </View>
    );
  }

  return (
    <View collapsable={false} className="flex-1 bg-header">
      <NativeStackScreenOptions options={{ sheetCornerRadius: 28 }} />
      <AppBar sheet title={m(TITLE)} hideBottomBorder onBack={close} />
      <ScreenContent>{content}</ScreenContent>
    </View>
  );
}

interface LinkProps {
  readonly threadRef: ScopedThreadRef;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
}

function useGuestShareLevels({ environmentId }: ScopedThreadRef) {
  const canCreate = useAtomValue(serverEnvironment.createGuestShare.permissionAtom(environmentId));
  const mayOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const config = useAtomValue(environmentServerConfigsAtom, (configs) =>
    configs.get(environmentId),
  );
  return guestShareLevels(canCreate, mayOperate, config);
}

/** Runs one change to the link and keeps why the last one failed. */
function useLinkChange(onBusy: (busy: boolean) => void) {
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  const change = async <Input,>(
    run: (input: Input) => Promise<Parameters<typeof isAtomCommandInterrupted>[0]>,
    input: Input,
  ) => {
    onBusy(true);
    setError(null);
    const result = await run(input);
    onBusy(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const cause = squashAtomCommandFailure(result);
    setError(cause instanceof Error ? cause.message : gt`Could not change the link.`);
  };
  return { error, change };
}

function NewLink({ threadRef, busy, onBusy }: LinkProps) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId } = threadRef;
  // From the thread list the detail loads only now; until it does, a live link is unknown.
  const threadLoaded = useAtomValue(
    environmentThreadDetails.threadAtom(threadRef),
    (thread) => thread !== null,
  );
  const threadDeleted = useAtomValue(
    environmentThreadDetails.statusAtom(threadRef),
    (status) => status === "deleted",
  );
  const threadLoadError = useAtomValue(environmentThreadDetails.errorAtom(threadRef));
  const levels = useGuestShareLevels(threadRef);
  const [access, setAccess] = useState<GuestShareAccess>("view");
  const relayAvailable = useAtomValue(environmentServerConfigsAtom, (configs) =>
    canShareOverRelay(configs.get(environmentId)),
  );
  const [guestRoute, setRoute] = useState<"relay" | "tailnet">("relay");
  const viaRelay = relayAvailable && guestRoute === "relay";
  const createGuestShare = useAtomCommand(serverEnvironment.createGuestShare, {
    reportFailure: false,
  });
  const { error, change } = useLinkChange(onBusy);
  return (
    <>
      <AccessChoice levels={levels} value={access} disabled={busy} onChange={setAccess} />
      {relayAvailable ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={gt`Connection`}>
          <ListSection>
            <ListChoiceRow
              label={gt`Encrypted Relay`}
              description={m(GUEST_ROUTE_COPY.relay)}
              selected={viaRelay}
              disabled={busy}
              onPress={() => setRoute("relay")}
            />
            <ListChoiceRow
              label={gt`Tailscale HTTPS`}
              description={m(GUEST_ROUTE_COPY.tailnet)}
              selected={!viaRelay}
              disabled={busy}
              separated
              onPress={() => setRoute("tailnet")}
            />
          </ListSection>
        </View>
      ) : null}
      {threadLoaded ? null : (
        <Text className="text-sm text-foreground-muted">
          {threadDeleted
            ? gt`This thread was deleted.`
            : threadLoadError !== null
              ? threadErrorText(threadLoadError, m)
              : gt`Checking for an active link…`}
        </Text>
      )}
      <LinkError error={error} />
      <Button
        size="large"
        label={busy ? gt`Creating link…` : gt`Create link`}
        tone="primary"
        fullWidth
        loading={busy}
        disabled={levels.length === 0 || !threadLoaded}
        onPress={() =>
          void change(createGuestShare, {
            environmentId,
            input: { threadId, access, ...(viaRelay ? { viaRelay: true } : {}) },
          })
        }
      />
    </>
  );
}

function LiveLink({
  threadRef,
  share,
  busy,
  onBusy,
}: LinkProps & { readonly share: ThreadGuestShare }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId } = threadRef;
  const target = { threadId, shareId: share.id };
  const levels = useGuestShareLevels(threadRef);
  const access = useGuestShareAccess(share) ?? "view";
  const guests = useGuestsHere(threadRef, share.id);
  const link = useEnvironmentQuery(
    levels.length === 0 ? null : serverEnvironment.guestShareLink({ environmentId, input: target }),
  );
  const url = link.data?.url;
  const resetGuestShare = useAtomCommand(serverEnvironment.resetGuestShare, {
    reportFailure: false,
  });
  const setGuestShareAccess = useAtomCommand(serverEnvironment.setGuestShareAccess, {
    reportFailure: false,
  });
  const { stop, stopping } = useStopSharing(threadRef);
  const { error, change } = useLinkChange(onBusy);
  const [copiedAtMs, setCopiedAtMs] = useState<number | null>(null);
  const copyFeedbackEnded = useDeadlinePassed(
    copiedAtMs === null ? null : copiedAtMs + COPY_FEEDBACK_DURATION_MS,
  );
  const copied = copiedAtMs !== null && !copyFeedbackEnded;

  const copy = async (link: string) => {
    if (!(await tryCopyTextWithHaptic(link, { target: "guest link" }))) {
      Dialog.alert(gt`Could not copy`, gt`Try again.`);
      return;
    }
    setCopiedAtMs(Date.now());
  };
  const send = (link: string) => {
    // Android ignores `url`; iOS turns a `message` URL into plain text instead of a link preview.
    Share.share(Platform.OS === "ios" ? { url: link } : { message: link }).catch(
      (cause: unknown) => {
        console.error("Failed to share guest link.", cause);
        Dialog.alert(gt`Could not share the link`, gt`Copy it instead.`);
      },
    );
  };
  const reset = () =>
    Dialog.confirm({
      title: gt`Reset the link?`,
      message: gt`The current link stops working and everyone using it has to join again with the new one.`,
      confirmText: gt`Reset link`,
      destructive: true,
      onConfirm: () => void change(resetGuestShare, { environmentId, input: target }),
    });
  const allow = (next: GuestShareAccess) => {
    if (next === access) return;
    const apply = () =>
      void change(setGuestShareAccess, { environmentId, input: { ...target, access: next } });
    if (next !== "send") return apply();
    Dialog.confirm({
      title: gt`Let guests send messages?`,
      message: m(GUEST_SEND_WARNING),
      confirmText: gt`Allow`,
      onConfirm: apply,
    });
  };

  return (
    <>
      <View className="flex-row gap-3">
        <View className="flex-1">
          <Button
            size="large"
            label={copied ? gt`Copied` : gt`Copy link`}
            icon={copied ? "checkmark" : "doc.on.doc"}
            fullWidth
            disabled={url === undefined}
            onPress={() => {
              if (url !== undefined) void copy(url);
            }}
          />
        </View>
        <View className="flex-1">
          <Button
            size="large"
            label={gt`Share`}
            icon="square.and.arrow.up"
            tone="primary"
            fullWidth
            disabled={url === undefined}
            onPress={() => {
              if (url !== undefined) send(url);
            }}
          />
        </View>
      </View>
      <AccessChoice
        levels={levels.includes(access) ? levels : [...levels, access]}
        value={access}
        disabled={busy || levels.length === 0}
        onChange={allow}
      />
      <View className="gap-1">
        <Text className="text-sm text-foreground">
          {guests.length === 0 ? gt`No one is here yet` : m(guestsHereLabel(guests.length))}
        </Text>
        {guests.length === 0 ? null : (
          <Text className="text-sm text-foreground-muted">
            {guests.map((guest) => guest.name).join(", ")}
          </Text>
        )}
      </View>
      <LinkError error={error ?? link.error} />
      <View className="flex-row gap-3">
        <View className="flex-1">
          <Button
            size="large"
            label={gt`Reset link`}
            tone="secondary"
            fullWidth
            disabled={busy || levels.length === 0}
            onPress={reset}
          />
        </View>
        <View className="flex-1">
          <Button
            size="large"
            label={gt`Stop sharing`}
            tone="danger"
            fullWidth
            disabled={busy || stopping}
            onPress={stop}
          />
        </View>
      </View>
    </>
  );
}

function AccessChoice({
  levels,
  value,
  disabled,
  onChange,
}: {
  readonly levels: ReadonlyArray<GuestShareAccess>;
  readonly value: GuestShareAccess;
  readonly disabled: boolean;
  readonly onChange: (access: GuestShareAccess) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <View
      className="gap-2"
      accessibilityRole="radiogroup"
      accessibilityLabel={gt`Anyone with the link`}
    >
      <Text className="px-1 text-sm font-medium text-foreground">
        <T>Anyone with the link</T>
      </Text>
      <ListSection>
        {levels.map((level, index) => (
          <ListChoiceRow
            key={level}
            label={m(GUEST_ACCESS_COPY[level].label)}
            description={m(GUEST_ACCESS_COPY[level].description)}
            selected={value === level}
            separated={index > 0}
            disabled={disabled}
            onPress={() => onChange(level)}
          />
        ))}
      </ListSection>
      {value === "send" ? (
        <Text className="px-1 text-xs text-warning-foreground">{m(GUEST_SEND_WARNING)}</Text>
      ) : null}
    </View>
  );
}

function LinkError({ error }: { readonly error: string | null }) {
  return error === null ? null : (
    <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
      {error}
    </Text>
  );
}
