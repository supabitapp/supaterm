import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  type AppFleet,
  appFleetComputerActions,
  fleetHostChoices,
  fleetMemberActions,
  fleetMemberStatusDetail,
  fleetMemberStatusText,
  fleetSelfExit,
  groupFleetMembers,
} from "@supaterm/client-runtime/state/fleet";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetMember, FleetState } from "@supaterm/contracts/fleet";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { useEnvironmentServerConfig } from "../../../state/entities";
import {
  appFleets,
  type ConnectedFleetHost,
  fleetEnvironment,
  fleetHostsAtom,
} from "../../../state/fleet";
import { useEnvironmentQuery } from "../../../state/query";
import { useAtomCommand } from "../../../state/use-atom-command";
import { ProblemRow } from "../components/ProblemRow";
import { SettingsNote } from "../components/SettingsNote";
import { SettingsScreen } from "../components/SettingsScreen";
import { SettingsSection } from "../components/SettingsSection";
import { SettingsSelectRow } from "../components/SettingsSelectRow";
import {
  appComputerStatus,
  appSymbol,
  FleetMemberRow,
  type FleetRowStatus,
  membershipStatus,
  useComputerSymbols,
} from "./FleetMemberRow";
import { useFleetActions, useFleetTask } from "./useFleetActions";
import { usePairThisApp } from "./usePairThisApp";

/** Settings → Environments → Fleet: who is in it, and every way in and out. */
export function SettingsFleetRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const hosts = useAtomValue(fleetHostsAtom);
  const fleets = useAtomValue(appFleets.appFleetsAtom);
  const [picked, setPicked] = useState<EnvironmentId | null>(null);
  const choices = fleetHostChoices(hosts);
  const host = choices.find(({ environmentId }) => environmentId === picked) ?? choices[0] ?? null;
  const inFleet = hosts.some(({ snapshot }) => snapshot?.fleet != null);
  const asking = !inFleet && hosts.some(({ snapshot, failed }) => snapshot === null && !failed);

  return (
    <SettingsScreen title={gt({ context: "a group of the user's own computers" })`Fleet`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {asking ? (
          <SettingsSection>
            <ListActionRow label={gt`Loading…`} loading onPress={() => undefined} />
          </SettingsSection>
        ) : !inFleet && fleets.length > 0 ? (
          fleets.map((fleet) => <AppFleetList key={fleet.fleetId} fleet={fleet} />)
        ) : host === null ? (
          <SettingsNote>
            <T>Connect to a computer with full access to create a fleet or join one.</T>
          </SettingsNote>
        ) : (
          <>
            {choices.length > 1 ? (
              <SettingsSection>
                <SettingsSelectRow
                  label={gt`Computer`}
                  value={host.label}
                  actions={choices.map(({ environmentId, label, snapshot }) => {
                    const status = snapshot?.fleet?.selfStatus ?? "active";
                    return {
                      id: environmentId,
                      title: label,
                      ...(status === "active"
                        ? {}
                        : { subtitle: fleetMemberStatusText(status, m) }),
                      state: environmentId === host.environmentId ? "on" : "off",
                    };
                  })}
                  onSelect={(id) =>
                    setPicked(
                      choices.find(({ environmentId }) => environmentId === id)?.environmentId ??
                        null,
                    )
                  }
                />
              </SettingsSection>
            ) : null}
            <HostFleet key={host.environmentId} host={host} hosts={hosts} fleets={fleets} />
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function HostFleet(props: {
  readonly host: ConnectedFleetHost;
  readonly hosts: ReadonlyArray<ConnectedFleetHost>;
  readonly fleets: ReadonlyArray<AppFleet>;
}) {
  const gt = useGT();
  const { host } = props;
  const { error, refresh } = useEnvironmentQuery(
    fleetEnvironment.fleetSnapshot(host.environmentId),
  );
  if (host.snapshot === null) {
    return (
      <SettingsSection>
        <ProblemRow
          title={gt`Could not load the fleet`}
          reason={error ?? gt`The environment request failed.`}
          retry={refresh}
        />
      </SettingsSection>
    );
  }
  const { fleet, disabled } = host.snapshot;
  return (
    <>
      {disabled === undefined ? null : <SettingsNote selectable>{disabled}</SettingsNote>}
      {fleet !== null ? (
        <FleetMembers
          host={host}
          fleet={fleet}
          hosts={props.hosts}
          appFleet={props.fleets.find(({ fleetId }) => fleetId === fleet.fleetId) ?? null}
          locked={disabled !== undefined}
        />
      ) : disabled === undefined ? (
        <NoFleet host={host} />
      ) : null}
    </>
  );
}

function NoFleet({ host }: { readonly host: ConnectedFleetHost }) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId } = host;
  const canCreate = useAtomValue(fleetEnvironment.create.permissionAtom(environmentId));
  const canJoin = useAtomValue(fleetEnvironment.join.permissionAtom(environmentId));
  const create = useAtomCommand(fleetEnvironment.create, {
    reportFailure: false,
    reportDefect: false,
  });
  const { running, run } = useFleetTask();
  return (
    <View className="items-center gap-6 px-4 py-8">
      <View className="max-w-sm items-center gap-2">
        <Text
          accessibilityRole="header"
          textRole="title"
          className="text-center font-supaterm-bold"
        >
          {gt`Pair once, reach every computer`}
        </Text>
        <Text textRole="body" className="text-center text-foreground-muted">
          {gt`A fleet links your computers. An app paired with one of them reaches all of them, and their agents can work across them.`}
        </Text>
      </View>
      <View className="w-full max-w-sm gap-2">
        <Button
          fullWidth
          tone="contrast"
          label={gt`Create fleet`}
          accessibilityHint={gt`Starts a fleet with ${{ computer: host.label }} in it`}
          loading={running !== null}
          disabled={!canCreate}
          onPress={() =>
            void run("create", gt`Could not create the fleet`, () =>
              create({ environmentId, input: {} }),
            )
          }
        />
        <Button
          fullWidth
          tone="text"
          label={gt`Join a fleet`}
          disabled={!canJoin || running !== null}
          onPress={() => navigation.navigate("SettingsFleetJoin", { environmentId })}
        />
      </View>
    </View>
  );
}

function FleetMembers(props: {
  readonly host: ConnectedFleetHost;
  readonly fleet: FleetState;
  readonly hosts: ReadonlyArray<ConnectedFleetHost>;
  readonly appFleet: AppFleet | null;
  /** An administrator keeps this computer out of fleets. */
  readonly locked: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { appFleet, fleet, host, hosts, locked } = props;
  const { environmentId } = host;
  const capabilities = useEnvironmentServerConfig(environmentId)?.environment.capabilities;
  const symbolOf = useComputerSymbols();
  const actions = useFleetActions(environmentId, host.label);
  const thisApp = usePairThisApp(environmentId, host.label);
  const [showFormer, setShowFormer] = useState(false);
  const active = fleet.selfStatus === "active" && !locked;
  const { computers, apps, former } = groupFleetMembers(
    fleet.members,
    appFleet === null ? [] : [appFleet.enrollmentId],
  );
  // An app that was removed pairs again as a new member.
  const isPaired = appFleet?.status === "active" || appFleet?.status === "suspended";
  const nextStep = fleetSelfExit(fleet.selfStatus);
  // By enrollment: a computer that joined again must not leave through its old row.
  const leavable = new Set(
    hosts.flatMap(({ snapshot }) =>
      snapshot?.fleet?.fleetId === fleet.fleetId ? [snapshot.fleet.self] : [],
    ),
  );
  const activeComputers = computers.filter(({ status }) => status === "active").length;

  const row = (member: FleetMember) => {
    const isThisApp = member.enrollmentId === appFleet?.enrollmentId;
    const computer =
      member.kind === "computer"
        ? appFleet?.computers.find(({ enrollmentId }) => enrollmentId === member.enrollmentId)
        : undefined;
    const status: FleetRowStatus | null =
      membershipStatus(member, m) ??
      (member.deniedHere === true
        ? { text: gt`Blocked on ${{ computer: host.label }}`, tone: "warning" }
        : computer === undefined
          ? null
          : appComputerStatus(computer, m));
    const label = computer?.label ?? member.label;
    return (
      <FleetMemberRow
        key={member.enrollmentId}
        icon={
          member.kind === "computer"
            ? symbolOf(member.environmentId, member.os)
            : appSymbol(member.os)
        }
        label={label}
        status={status}
        isThisApp={isThisApp}
        hostLabel={host.label}
        actions={fleetMemberActions(member, {
          access: computer?.access,
          canLeave: leavable.has(member.enrollmentId),
          canRemove: active,
          isThisApp,
        })}
        busy={actions.running === member.enrollmentId}
        disabled={actions.running !== null}
        onAction={(action) =>
          actions.start(action, {
            fleetId: fleet.fleetId,
            enrollmentId: member.enrollmentId,
            environmentId: member.environmentId,
            label,
            isThisApp,
            isGone: member.status === "removed" || member.status === "departed",
            hasPeers: activeComputers > 1,
          })
        }
      />
    );
  };

  if (!active && !locked && fleet.selfStatus !== "suspended") {
    return (
      <SettingsSection
        separated
        separatorInset="text"
        footer={fleetMemberStatusDetail(fleet.selfStatus, "computer", m) ?? undefined}
      >
        <ListRowLayout
          icon="exclamationmark.triangle"
          label={host.label}
          description={fleetMemberStatusText(fleet.selfStatus, m)}
          descriptionTone="warning"
        />
        {nextStep === null ? null : (
          <ListActionRow
            icon="xmark.circle"
            tone="danger"
            label={nextStep === "leave" ? gt`Leave fleet` : gt`Forget fleet`}
            loading={actions.running !== null}
            onPress={() =>
              nextStep === "leave"
                ? actions.start("leave", {
                    fleetId: fleet.fleetId,
                    enrollmentId: fleet.self,
                    environmentId,
                    label: host.label,
                    hasPeers: activeComputers > 0,
                  })
                : actions.forgetFleet(environmentId, host.label)
            }
          />
        )}
      </SettingsSection>
    );
  }

  return (
    <>
      <SettingsSection title={gt`Computers`} separated separatorInset="text">
        {active ? (
          <ListRow
            icon="plus"
            label={gt`Add computer`}
            onPress={() => navigation.navigate("SettingsFleetAddComputer", { environmentId })}
          />
        ) : null}
        {computers.map(row)}
      </SettingsSection>
      <SettingsSection
        title={gt({ context: "section heading, apps signed in to a fleet" })`Apps`}
        separated
        separatorInset="text"
        footer={
          apps.length === 0
            ? gt`An app paired with the fleet reaches every computer in it.`
            : undefined
        }
      >
        {active && capabilities?.fleetApps === true ? (
          <ListRow
            icon="plus"
            label={gt`Pair app`}
            onPress={() => navigation.navigate("SettingsPairingLink", { environmentId })}
          />
        ) : null}
        {active && !isPaired && capabilities?.fleetApps === true ? (
          <ListActionRow
            icon="iphone"
            label={gt`Pair this app`}
            loading={thisApp.pairing}
            onPress={thisApp.start}
          />
        ) : null}
        {apps.map(row)}
      </SettingsSection>
      {former.length === 0 ? null : (
        <SettingsSection separated separatorInset="text">
          <ListActionRow
            icon="clock"
            label={gt({ context: "disclosure, members that left or were removed" })`Former`}
            detail={String(former.length)}
            expanded={showFormer}
            onPress={() => setShowFormer(!showFormer)}
          />
          {showFormer ? former.map(row) : null}
        </SettingsSection>
      )}
    </>
  );
}

/** This app's own record of its fleet, for when no computer in it can answer. */
function AppFleetList({ fleet }: { readonly fleet: AppFleet }) {
  const gt = useGT();
  const m = useMessages();
  const symbolOf = useComputerSymbols();
  const actions = useFleetActions(null);
  const membership = membershipStatus({ status: fleet.status, kind: "app" }, m);
  return (
    <>
      <SettingsSection
        title={gt`Computers`}
        separated
        separatorInset="text"
        footer={gt`No computer in this fleet is connected, so its members can't be changed now.`}
      >
        {fleet.computers.map((computer) => (
          <FleetMemberRow
            key={computer.enrollmentId}
            icon={symbolOf(computer.environmentId, computer.os)}
            label={computer.label}
            status={appComputerStatus(computer, m)}
            actions={appFleetComputerActions(computer.access)}
            busy={actions.running === computer.enrollmentId}
            disabled={actions.running !== null}
            onAction={(action) => actions.start(action, computer)}
          />
        ))}
      </SettingsSection>
      <SettingsSection>
        <FleetMemberRow
          icon="iphone"
          label={gt`This app`}
          status={membership}
          actions={["sign-out"]}
          busy={actions.running === fleet.enrollmentId}
          disabled={actions.running !== null}
          onAction={(action) =>
            actions.start(action, {
              fleetId: fleet.fleetId,
              enrollmentId: fleet.enrollmentId,
              label: gt`This app`,
              isThisApp: true,
            })
          }
        />
      </SettingsSection>
    </>
  );
}
