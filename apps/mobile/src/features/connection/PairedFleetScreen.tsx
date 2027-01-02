import { useAtomValue } from "@effect/atom-react";
import type { PairingFleetOutcome } from "@supaterm/client-runtime/connection";
import { pairingFleetText } from "@supaterm/client-runtime/state/fleet";
import { useGT, useMessages } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { appFleets } from "../../state/fleet";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";

/** What a fleet invitation did, and which of the fleet's computers to use on this device. */
export function PairedFleetScreen(props: {
  readonly outcome: PairingFleetOutcome;
  readonly inSheet: boolean;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { outcome, onDone } = props;
  const fleets = useAtomValue(appFleets.appFleetsAtom);
  const { onSetEnvironmentEnabled } = useRemoteConnections();
  const joined =
    outcome._tag === "joined" ? fleets.find(({ fleetId }) => fleetId === outcome.fleetId) : null;
  const computers =
    joined?.computers.filter(({ access }) => access === "on" || access === "off") ?? [];
  return (
    <SettingsScreen
      title={gt({ context: "status, this app was paired" })`Paired`}
      onClose={props.inSheet ? onDone : undefined}
    >
      <ScreenScrollView
        nestedScrollEnabled
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <Text accessibilityLiveRegion="polite" textRole="body" className="px-4">
          {pairingFleetText(outcome, fleets, m)}
        </Text>
        {computers.length < 2 ? null : (
          <SettingsSection
            title={gt`Use on this device`}
            separated
            footer={gt`Turn on the computers you want here. You can change this later under Environments.`}
          >
            {computers.map(({ environmentId, label, access }) => (
              <SettingsSwitchRow
                key={environmentId}
                label={label}
                value={access === "on"}
                onValueChange={(on) => void onSetEnvironmentEnabled(environmentId, on)}
              />
            ))}
          </SettingsSection>
        )}
        <Button fullWidth tone="primary" label={gt`Done`} onPress={onDone} />
      </ScreenScrollView>
    </SettingsScreen>
  );
}
