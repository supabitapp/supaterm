import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  fleetBaseEnvironment,
  fleetMemberRows,
  fleetPendingRemovals,
  type FleetMemberRow,
  type FleetMemberStatus,
} from "@supaterm/client-runtime/fleet";
import { formatConjunctionList } from "@supaterm/client-runtime/list-format";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetMemberKey, FleetView } from "@supaterm/contracts/fleet";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import { useContext, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import {
  fleet,
  fleetCandidatesAtom,
  fleetDeviceKeyAtom,
  fleetEnabledAtom,
} from "../../state/fleet";
import { environmentPresentations } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsNote } from "../settings/components/SettingsNote";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";

const NOT_PERMITTED_ATOM = Atom.make(false).pipe(Atom.withLabel("mobile-fleet:not-permitted"));

type FleetExit =
  | { readonly kind: "device" }
  | { readonly kind: "computer"; readonly environmentId: EnvironmentId; readonly label: string };

export function SettingsFleetRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const enabled = useAtomValue(fleetEnabledAtom);
  return (
    <SettingsScreen title={gt`Fleet`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {enabled ? (
          <FleetPage />
        ) : (
          <SettingsNote>
            <T>Turn on Fleet in Settings → General → Labs.</T>
          </SettingsNote>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function useFleetPage() {
  const { candidates, loading } = useAtomValue(fleetCandidatesAtom);
  const deviceKey = useAtomValue(fleetDeviceKeyAtom);
  const base = fleetBaseEnvironment(candidates);
  const view = candidates.find((candidate) => candidate.environmentId === base)?.view;
  return {
    base,
    view: view?.self == null ? null : view,
    loading,
    deviceKey: AsyncResult.isInitial(deviceKey)
      ? undefined
      : AsyncResult.getOrElse(deviceKey, () => null),
  };
}

function FleetPage() {
  const page = useFleetPage();
  const loading = (
    <View className="items-center py-8">
      <AppActivityIndicator />
    </View>
  );
  if (page.deviceKey === undefined) return loading;
  if (page.view === null && page.deviceKey === null) {
    return page.loading ? loading : <FleetEmptyState base={page.base} />;
  }
  return (
    <FleetMembers
      base={page.view === null ? null : page.base}
      view={page.view}
      deviceKey={page.deviceKey}
      opening={page.loading}
    />
  );
}

function FleetEmptyState({ base }: { readonly base: EnvironmentId | null }) {
  const gt = useGT();
  const navigation = useNavigation();
  const join = () => navigation.navigate("FleetJoin");
  return (
    <>
      <EmptyState
        variant="plain"
        title={gt`Your computers aren't in a Fleet yet`}
        detail={gt`Add a device to start your Fleet. Every computer you add later shows up everywhere.`}
        action={
          <View className="items-center gap-2">
            {base === null ? (
              <Button tone="primary" label={gt`Join a Fleet`} onPress={join} />
            ) : (
              <>
                <Button
                  tone="primary"
                  icon="plus"
                  label={gt`Add device`}
                  onPress={() => navigation.navigate("FleetInvite", { environmentId: base })}
                />
                <Button tone="text" label={gt`Join a Fleet`} onPress={join} />
              </>
            )}
          </View>
        }
      />
      {base === null ? (
        <SettingsNote>
          <T>
            To add devices, connect to a computer you have full access to that runs the latest
            Supaterm.
          </T>
        </SettingsNote>
      ) : null}
    </>
  );
}

function useStatusLabel() {
  const gt = useGT();
  // The phone is never a Fleet computer, so the computer it reads the Fleet through is one it reaches.
  const labels: Record<FleetMemberStatus, string> = {
    "this-computer": gt({ context: "Fleet computer status" })`Online`,
    "this-device": gt`This device`,
    online: gt({ context: "Fleet computer status" })`Online`,
    offline: gt({ context: "Fleet computer status" })`Offline`,
    opening: gt({ context: "Fleet computer status" })`Opening…`,
  };
  return (status: FleetMemberStatus | null) => (status === null ? undefined : labels[status]);
}

function useFailureMessage() {
  const messages = useMessages();
  return (result: AtomCommandResult<unknown, unknown>, fallback: string) =>
    result._tag === "Failure" && !isAtomCommandInterrupted(result)
      ? (errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? fallback)
      : null;
}

function FleetMembers({
  base,
  view,
  deviceKey,
  opening,
}: {
  readonly base: EnvironmentId | null;
  readonly view: FleetView | null;
  readonly deviceKey: FleetMemberKey | null;
  readonly opening: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const navigation = useNavigation();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const canInvite = useAtomValue(
    base === null ? NOT_PERMITTED_ATOM : fleet.invite.permissionAtom(base),
  );
  const canRemove = useAtomValue(
    base === null ? NOT_PERMITTED_ATOM : fleet.remove.permissionAtom(base),
  );
  const remove = useAtomCommand(fleet.remove, { reportFailure: false });
  const failureMessage = useFailureMessage();
  const statusLabel = useStatusLabel();
  const [removing, setRemoving] = useState<FleetMemberKey | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const rows =
    view === null
      ? []
      : fleetMemberRows(
          view,
          (environmentId) => {
            const host = presentations.get(environmentId);
            if (host === undefined) return null;
            return host.connection.phase === "connected" ? "connected" : "saved";
          },
          deviceKey,
        );
  const computers = rows.filter((row) => row.kind === "computer");
  const devices = rows.filter((row) => row.kind === "device");
  const self = computers.find((row) => row.status === "this-computer");
  const exit: FleetExit | null =
    deviceKey !== null
      ? { kind: "device" }
      : base !== null && self !== undefined
        ? { kind: "computer", environmentId: base, label: self.label }
        : null;

  const confirmRemove = (row: FleetMemberRow) => {
    if (base === null) return;
    void Dialog.confirm({
      title: gt`Remove ${{ label: row.label }} from Fleet?`,
      message: gt`${{ label: row.label }} loses access to every Fleet computer once each one hears about it.`,
      confirmText: gt({ context: "verb, removes a member from a Fleet" })`Remove`,
      destructive: true,
      onConfirm: () => {
        setRemoving(row.key);
        setProblem(null);
        void remove({ environmentId: base, input: { key: row.key } }).then((result) => {
          setRemoving(null);
          setProblem(failureMessage(result, gt`Could not remove ${{ label: row.label }}.`));
        });
      },
    });
  };

  const memberRow = (row: FleetMemberRow) => (
    <FleetMemberListRow
      key={row.key}
      row={row}
      status={statusLabel(row.status)}
      removing={removing === row.key}
      onRemove={
        canRemove && row.status !== "this-device" && removing === null
          ? () => confirmRemove(row)
          : undefined
      }
    />
  );

  return (
    <>
      {problem !== null ? (
        <SettingsNote tone="danger" selectable>
          {problem}
        </SettingsNote>
      ) : null}
      <SettingsSection title={gt`Computers`} separated separatorInset="text">
        {computers.length > 0 ? (
          computers.map(memberRow)
        ) : (
          <ListRowLayout
            icon="desktopcomputer"
            label={
              opening
                ? gt`Opening your Fleet computers…`
                : gt`None of your Fleet computers is online.`
            }
            disabled
          />
        )}
      </SettingsSection>
      {(canInvite && base !== null) || devices.length > 0 ? (
        <SettingsSection title={gt`Devices`} separated separatorInset="text">
          {canInvite && base !== null ? (
            <ListRow
              icon="plus"
              label={gt`Add device`}
              onPress={() => navigation.navigate("FleetInvite", { environmentId: base })}
            />
          ) : null}
          {devices.map(memberRow)}
        </SettingsSection>
      ) : null}
      {view === null
        ? null
        : fleetPendingRemovals(view).map((removal) => (
            <SettingsNote key={removal.key} live>
              {gt`${{ label: removal.label }} was removed. Waiting for ${{
                names: formatConjunctionList(removal.waitingFor, locale, messages),
              }} to confirm.`}
            </SettingsNote>
          ))}
      {exit === null ? null : <LeaveFleetSection exit={exit} />}
    </>
  );
}

function FleetMemberListRow({
  row,
  status,
  removing,
  onRemove,
}: {
  readonly row: FleetMemberRow;
  readonly status: string | undefined;
  readonly removing: boolean;
  readonly onRemove: (() => void) | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const icon = row.kind === "computer" ? "desktopcomputer" : "iphone";
  const detailTone = row.status === "online" || row.status === "this-computer" ? "good" : "muted";
  if (onRemove === undefined && !removing) {
    return <ListRowLayout icon={icon} label={row.label} detail={status} detailTone={detailTone} />;
  }
  return (
    <View>
      <ListActionRow
        icon={icon}
        label={row.label}
        detail={status}
        detailTone={detailTone}
        accessibilityHint=""
        expanded={open}
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <ListActionRow
          icon="xmark.circle"
          tone="danger"
          label={removing ? gt`Removing…` : gt`Remove from Fleet`}
          loading={removing}
          disabled={onRemove === undefined}
          onPress={onRemove}
        />
      ) : null}
    </View>
  );
}

function LeaveFleetSection({ exit }: { readonly exit: FleetExit }) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const leave = useAtomCommand(fleet.leave, { reportFailure: false });
  const leaveAsDevice = useAtomCommand(fleet.leaveAsDevice, { reportFailure: false });
  const canLeave = useAtomValue(
    exit.kind === "device" ? NOT_PERMITTED_ATOM : fleet.leave.permissionAtom(exit.environmentId),
  );
  const failureMessage = useFailureMessage();
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (exit.kind === "computer" && !canLeave) return null;

  const run = (left: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    setLeaving(true);
    setProblem(null);
    void left().then((result) => {
      setLeaving(false);
      setProblem(failureMessage(result, gt`Could not leave the Fleet.`));
      registry.refresh(fleetDeviceKeyAtom);
    });
  };
  const confirm = () =>
    void Dialog.confirm({
      title: gt`Leave Fleet?`,
      message:
        exit.kind === "device"
          ? gt`This device loses access to every Fleet computer once each one hears about it.`
          : gt`${{ label: exit.label }} leaves the Fleet. The other computers and devices stay in it.`,
      confirmText: gt({ context: "verb, leaves a Fleet" })`Leave`,
      destructive: true,
      onConfirm: () =>
        run(() =>
          exit.kind === "device"
            ? leaveAsDevice(undefined)
            : leave({ environmentId: exit.environmentId, input: {} }),
        ),
    });
  return (
    <SettingsSection problem={problem ?? undefined}>
      <ListActionRow
        icon="xmark.circle"
        tone="danger"
        label={leaving ? gt`Leaving…` : gt`Leave Fleet`}
        loading={leaving}
        onPress={confirm}
      />
    </SettingsSection>
  );
}
