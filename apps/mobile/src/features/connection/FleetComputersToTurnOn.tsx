import { useAtomValue } from "@effect/atom-react";
import { appFleetComputerAccessText } from "@supaterm/client-runtime/state/fleet";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { appFleets, turnOnFleetComputer } from "../../state/fleet";
import { useComputerSymbols } from "../settings/fleet/FleetMemberRow";
import { environmentStatusText } from "./environmentStatusText";

/**
 * The fleet's computers a picker would offer if they were on. Picking one turns it on, and it
 * stays here until the picker lists it itself.
 */
export function FleetComputersToTurnOn(props: {
  readonly listed: ReadonlySet<EnvironmentId>;
  /** Said of a computer that connected and still is not one to pick. */
  readonly unusable: string;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const symbolOf = useComputerSymbols();
  const fleets = useAtomValue(appFleets.appFleetsAtom);
  const [picked, setPicked] = useState<ReadonlySet<EnvironmentId>>(new Set());
  const computers = fleets
    .flatMap((fleet) => fleet.computers)
    .filter(
      ({ environmentId, access }) =>
        !props.listed.has(environmentId) &&
        (access === "off" || (access === "on" && picked.has(environmentId))),
    );
  if (computers.length === 0) return null;
  return (
    <ListSection title={gt`More in your fleet`} separated separatorInset="text">
      {computers.map(({ environmentId, label, os, access, connection }) => {
        const on = access === "on";
        return (
          <ListActionRow
            key={environmentId}
            icon={symbolOf(environmentId, os)}
            label={label}
            labelLines={1}
            accessibilityLabel={on ? undefined : gt`Turn on ${{ computer: label }}`}
            description={
              !on || connection === null
                ? appFleetComputerAccessText("off", m)
                : connection === "connected"
                  ? props.unusable
                  : environmentStatusText({ phase: connection, error: null, traceId: null }, m)
            }
            actionLabel={on ? undefined : gt({ context: "switch an environment on" })`Turn on`}
            loading={connection === "connecting"}
            disabled={props.disabled || on}
            onPress={() => {
              setPicked((current) => new Set(current).add(environmentId));
              turnOnFleetComputer(environmentId);
            }}
          />
        );
      })}
    </ListSection>
  );
}
