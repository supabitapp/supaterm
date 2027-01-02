import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  fleetHostChoices,
  fleetMemberStatusText,
  groupFleetMembers,
} from "@supaterm/client-runtime/state/fleet";
import { part, plural, useGT, useMessages } from "gt-react-native";

import { ListRow } from "../../../components/ui/ListRow";
import { appFleets, fleetAvailableAtom, fleetHostsAtom } from "../../../state/fleet";
import { SettingsSection } from "../components/SettingsSection";

/** The way into Fleet from Environments. Shows nothing where no computer or app can be in one. */
export function FleetSection() {
  return useAtomValue(fleetAvailableAtom) ? <FleetRow /> : null;
}

function FleetRow() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const [host] = fleetHostChoices(useAtomValue(fleetHostsAtom));
  const appFleet = useAtomValue(appFleets.appFleetsAtom)[0];
  const fleet = host?.snapshot?.fleet ?? null;
  const problem = fleet?.selfStatus ?? appFleet?.status ?? "active";
  const count =
    fleet === null
      ? (appFleet?.computers.filter(({ status }) => status === "active").length ?? null)
      : groupFleetMembers(fleet.members).computers.length;
  return (
    <SettingsSection>
      <ListRow
        icon="point.3.connected.trianglepath.dotted"
        label={gt({ context: "a group of the user's own computers" })`Fleet`}
        description={
          problem !== "active"
            ? fleetMemberStatusText(problem, m)
            : count === null
              ? gt`Pair once, reach every computer`
              : gt`${plural(
                  { count },
                  {
                    one: part`${{ count }} computer`,
                    other: part`${{ count }} computers`,
                  },
                )}`
        }
        descriptionTone={problem === "active" ? "muted" : "warning"}
        oneLine
        onPress={() => navigation.navigate("SettingsFleet")}
      />
    </SettingsSection>
  );
}
