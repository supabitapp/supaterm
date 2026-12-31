import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { toServerClock } from "@supaterm/client-runtime/clock";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { numberedPairingWords } from "@supaterm/client-runtime/pairingWords";
import { formatExpiresInLabel } from "@supaterm/client-runtime/relative-time";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetInvitation, FleetMemberKey } from "@supaterm/contracts/fleet";
import { displayPairingWords } from "@supaterm/shared/iroh/protocol";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useState } from "react";
import { Platform, Share, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { fleet } from "../../state/fleet";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";
import { PairingQrCode } from "../settings/access/SettingsPairingLinkRouteScreen";
import { SettingsNote } from "../settings/components/SettingsNote";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";

type Invite =
  | { readonly _tag: "Creating" }
  | { readonly _tag: "Failed"; readonly error: unknown }
  | {
      readonly _tag: "Open";
      readonly invitation: FleetInvitation;
      /** Who was in the Fleet when the invitation was made, so the one who joins stands out. */
      readonly members: ReadonlySet<FleetMemberKey>;
    };

export function FleetInviteRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const { environmentId } = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [attempt, setAttempt] = useState(0);
  return (
    <SettingsScreen title={gt`Add device`} onClose={() => navigation.goBack()}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <FleetInvitationBody
          key={attempt}
          environmentId={environmentId}
          onRenew={() => setAttempt(attempt + 1)}
          onDone={() => navigation.goBack()}
        />
      </ScrollView>
    </SettingsScreen>
  );
}

/** One invitation, from creating it to its end. A new one remounts this. */
function FleetInvitationBody({
  environmentId,
  onRenew,
  onDone,
}: {
  readonly environmentId: EnvironmentId;
  readonly onRenew: () => void;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const registry = useContext(RegistryContext);
  const view = AsyncResult.getOrElse(
    useAtomValue(fleet.view({ environmentId, input: {} })),
    () => null,
  );
  const [invite, setInvite] = useState<Invite>({ _tag: "Creating" });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- an invitation lives as long as this sheet shows it: closing the sheet or replacing the invitation cancels it on the computer
  useEffect(() => {
    let shown = true;
    let created: string | null = null;
    const cancel = (id: string) =>
      void runAtomCommand(
        registry,
        fleet.cancelInvitation,
        { environmentId, input: { id } },
        { reportFailure: false },
      );
    void runAtomCommand(
      registry,
      fleet.invite,
      { environmentId, input: {} },
      { reportFailure: false },
    ).then((result) => {
      if (result._tag === "Success" && !shown) return cancel(result.value.id);
      if (!shown || isAtomCommandInterrupted(result)) return;
      if (result._tag === "Failure") {
        setInvite({ _tag: "Failed", error: squashAtomCommandFailure(result) });
        return;
      }
      created = result.value.id;
      const known = AsyncResult.getOrElse(
        registry.get(fleet.view({ environmentId, input: {} })),
        () => null,
      );
      setInvite({
        _tag: "Open",
        invitation: result.value,
        members: new Set(known?.state?.members.map(({ member }) => member.key)),
      });
    });
    return () => {
      shown = false;
      if (created !== null) cancel(created);
    };
  }, [registry, environmentId]);

  const joined =
    invite._tag === "Open"
      ? view?.state?.members.find(
          ({ member }) => member.key !== view.self && !invite.members.has(member.key),
        )?.member
      : undefined;

  if (joined !== undefined) {
    return (
      <EmptyState
        variant="plain"
        title={gt`${{ label: joined.label }} joined your Fleet`}
        detail={gt`It can open every Fleet computer now.`}
        actionLabel={gt({ context: "closes the Add device sheet" })`Done`}
        onAction={onDone}
      />
    );
  }
  if (invite._tag === "Creating") {
    return (
      <View className="items-center gap-3 py-8">
        <AppActivityIndicator />
        <Text textRole="footnote" className="text-foreground-muted">
          <T>Creating an invitation…</T>
        </Text>
      </View>
    );
  }
  if (invite._tag === "Failed") {
    return (
      <>
        <SettingsNote tone="danger" selectable>
          {errorDisplayMessage(invite.error, messages) ?? gt`Could not create an invitation.`}
        </SettingsNote>
        <Button tone="primary" label={gt`Try again`} onPress={onRenew} />
      </>
    );
  }
  return (
    <OpenInvitation
      environmentId={environmentId}
      invitation={invite.invitation}
      onRenew={onRenew}
    />
  );
}

function OpenInvitation({
  environmentId,
  invitation,
  onRenew,
}: {
  readonly environmentId: EnvironmentId;
  readonly invitation: FleetInvitation;
  readonly onRenew: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMs = toServerClock(environmentId, useVisibleSecondClock(true));
  const expiresAt = DateTime.formatIso(invitation.expiresAt);
  if (nowMs >= invitation.expiresAt.epochMilliseconds) {
    return (
      <EmptyState
        variant="plain"
        title={gt`This invitation expired`}
        detail={gt`Invitations work once, for five minutes.`}
        actionLabel={gt`New invitation`}
        onAction={onRenew}
      />
    );
  }
  const words = numberedPairingWords(invitation.words);
  return (
    <>
      <Text textRole="body" className="px-4 text-center text-foreground-secondary">
        <T>On the other device, scan this code or enter the four words.</T>
      </Text>
      <PairingQrCode
        url={invitation.invitationUrl}
        accessibilityLabel={gt`Fleet invitation. Scan to join on another device`}
      />
      {words === null ? (
        <Text selectable textRole="headline" className="px-4 text-center font-mono text-foreground">
          {displayPairingWords(invitation.words)}
        </Text>
      ) : (
        <View
          accessible
          accessibilityLabel={gt`Invitation words: ${{ words: displayPairingWords(invitation.words) }}`}
          className="flex-row flex-wrap justify-between gap-y-2"
        >
          {words.map(({ key, word, position }) => (
            <View
              key={key}
              className="flex-row items-baseline gap-3 rounded-xl bg-grouped-card px-4 py-3"
              style={{ width: "48.5%" }}
            >
              <Text textRole="footnote" className="text-foreground-muted tabular-nums">
                {position}
              </Text>
              <Text textRole="headline" className="font-mono text-foreground">
                {word}
              </Text>
            </View>
          ))}
        </View>
      )}
      <SettingsSection
        separated
        title={formatExpiresInLabel(expiresAt, nowMs, messages)}
        footer={gt`Anyone who joins can control your Fleet computers and add or remove devices.`}
      >
        <ListActionRow
          icon="square.and.arrow.up"
          label={gt({ context: "verb, opens the system share sheet" })`Share link`}
          onPress={() => {
            // Android ignores `url`. The rejection is dropped: it could repeat the link.
            Share.share(
              Platform.OS === "ios"
                ? { url: invitation.invitationUrl }
                : { message: invitation.invitationUrl },
            ).catch(() => undefined);
          }}
        />
        <ListActionRow
          icon="doc.on.doc"
          label={gt`Copy link`}
          onPress={() =>
            copyTextWithHaptic(invitation.invitationUrl, { target: "Fleet invitation link" })
          }
        />
      </SettingsSection>
    </>
  );
}
