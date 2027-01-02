import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { fleetConsentText } from "@supaterm/client-runtime/state/fleet";
import {
  type AtomCommandResult,
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetInvitationPreview } from "@supaterm/contracts/fleet";
import { readPairingAppLink } from "@supaterm/shared/remote";
import * as Haptics from "expo-haptics";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Keyboard, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "../../../components/ui/Button";
import { ListInputRow } from "../../../components/ui/ListInputRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { fleetEnvironment } from "../../../state/fleet";
import { environmentPresentations } from "../../../state/presentation";
import { useAtomCommand } from "../../../state/use-atom-command";
import { PairingScanner } from "../../connection/PairingScanner";
import { SettingsNote } from "../components/SettingsNote";
import { SettingsScreen } from "../components/SettingsScreen";
import { SettingsSection } from "../components/SettingsSection";

const QUIET = { reportFailure: false, reportDefect: false } as const;

/** Puts one connected computer in someone's fleet: read the invitation, say what it does, join. */
export function SettingsFleetJoinRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const { environmentId } = route.params;
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const label =
    useAtomValue(environmentPresentations.presentationAtom(environmentId))?.entry.target.label ??
    "";
  const allowed = useAtomValue(fleetEnvironment.join.permissionAtom(environmentId));
  const previewInvitation = useAtomCommand(fleetEnvironment.previewInvitation, QUIET);
  const joinFleet = useAtomCommand(fleetEnvironment.join, QUIET);
  const [typed, setTyped] = useState("");
  const [offer, setOffer] = useState<{
    readonly invitation: string;
    readonly preview: FleetInvitationPreview;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const ask = async <A,>(
    request: () => Promise<AtomCommandResult<A, unknown>>,
    onDone: (value: A) => void,
  ) => {
    if (inFlight.current) return;
    inFlight.current = true;
    Keyboard.dismiss();
    setBusy(true);
    setError(null);
    const result = await request();
    inFlight.current = false;
    setBusy(false);
    if (result._tag === "Success") onDone(result.value);
    else {
      setError(
        isAtomCommandInterrupted(result)
          ? gt`The connection dropped before this finished.`
          : atomCommandFailureMessage(result, m),
      );
    }
  };
  const open = (entered: string) => {
    const text = entered.trim();
    const invitation = readPairingAppLink(text) ?? text;
    if (invitation === "" || !allowed) return;
    void ask(
      () => previewInvitation({ environmentId, input: { invitation } }),
      (preview) => setOffer({ invitation, preview }),
    );
  };
  const join = (invitation: string) =>
    void ask(
      () => joinFleet({ environmentId, input: { invitation } }),
      () => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (navigation.isFocused()) navigation.goBack();
      },
    );

  return (
    <SettingsScreen
      title={gt`Join a fleet`}
      subtitle={label}
      confirm={
        offer === null
          ? {
              label: gt`Continue`,
              forward: true,
              disabled: !allowed || typed.trim() === "",
              loading: busy,
              onPress: () => open(typed),
            }
          : undefined
      }
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {offer === null ? (
          <>
            <SettingsSection
              problem={error ?? undefined}
              footer={gt`On a computer in the fleet, open Settings → Environments → Fleet → Add computer.`}
            >
              <ListInputRow
                accessibilityLabel={gt`Invitation`}
                keyboard="verbatim"
                value={typed}
                onChangeText={(text) => {
                  setTyped(text);
                  setError(null);
                }}
                placeholder={gt`Enter four words or paste an invitation`}
                disabled={busy}
                onSubmit={() => open(typed)}
              />
            </SettingsSection>
            <PairingScanner
              paused={busy}
              onScan={(invitation) => {
                setTyped(invitation);
                open(invitation);
              }}
            />
          </>
        ) : (
          <>
            <SettingsSection
              title={gt`${plural(
                { count: offer.preview.computers.length },
                {
                  one: part`Join ${{ count: offer.preview.computers.length }} computer`,
                  other: part`Join ${{ count: offer.preview.computers.length }} computers`,
                },
              )}`}
              separated
              separatorInset="text"
              problem={error ?? undefined}
            >
              {offer.preview.computers.map((computer, index) => (
                <ListRowLayout
                  // oxlint-disable-next-line react/no-array-index-key -- two computers can share a name, and the list never reorders
                  key={`${index}:${computer}`}
                  icon="desktopcomputer"
                  label={computer}
                />
              ))}
            </SettingsSection>
            <SettingsNote>{fleetConsentText("computer", m)}</SettingsNote>
            <View className="gap-2">
              <Button
                fullWidth
                tone="primary"
                label={gt`Join fleet`}
                loading={busy}
                disabled={!allowed}
                onPress={() => join(offer.invitation)}
              />
              <Button
                fullWidth
                tone="text"
                label={gt`Use another invitation`}
                disabled={busy}
                onPress={() => {
                  setOffer(null);
                  setTyped("");
                  setError(null);
                }}
              />
            </View>
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
