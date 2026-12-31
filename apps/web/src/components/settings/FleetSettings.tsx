import {
  fleetBaseEnvironment,
  fleetMemberRows,
  fleetPendingRemovals,
  type FleetMemberRow,
  type FleetMemberStatus,
} from "@supaterm/client-runtime/fleet";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetInvitation, FleetView } from "@supaterm/contracts/fleet";
import { LaptopIcon, SmartphoneIcon } from "@supaterm/icons";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { isElectron } from "~/env";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { fleet, useFleetCandidates, useFleetEnabled } from "~/state/fleet";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { FleetInvitationDialog } from "./FleetInvitationDialog";
import { FleetJoinDialog } from "./FleetJoinDialog";
import {
  SettingsEmptyRow,
  SettingsGroupNote,
  SettingsLoadingNotice,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";

/** Every computer and device in the user's Fleet, managed through one computer they own. */
export function FleetSettings() {
  const gt = useGT();
  const enabled = useFleetEnabled();
  const candidates = useFleetCandidates();
  const base = fleetBaseEnvironment(candidates);
  const baseView = candidates.find((candidate) => candidate.environmentId === base)?.view;
  return (
    <SettingsPageContainer>
      {!enabled ? (
        <SettingsSection title={gt`Fleet`} hideTitle>
          <SettingsEmptyRow
            title={gt`Fleet is in Labs`}
            description={gt`Turn it on in Labs to connect all your computers and devices without an account.`}
            action={
              <Button variant="outline" size="sm" render={<Link to="/settings/labs" />}>
                <T>Open Labs</T>
              </Button>
            }
          />
        </SettingsSection>
      ) : base === null ? (
        <SettingsSection title={gt`Fleet`} hideTitle>
          <SettingsEmptyRow
            title={gt`No computer can start a Fleet yet`}
            description={gt`Connect a computer with full access in Environments. Fleet computers reach each other through the Encrypted Relay, so turn it on there too.`}
            action={
              <Button variant="outline" size="sm" render={<Link to="/settings/connections" />}>
                <T>Open Environments</T>
              </Button>
            }
          />
        </SettingsSection>
      ) : baseView === undefined ? (
        <SettingsLoadingNotice />
      ) : (
        <FleetMembers environmentId={base} view={baseView} />
      )}
    </SettingsPageContainer>
  );
}

function FleetMembers({
  environmentId,
  view,
}: {
  readonly environmentId: EnvironmentId;
  readonly view: FleetView;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connected = new Set(useConnectedEnvironmentIds());
  const saved = new Set(environments.map((environment) => environment.environmentId));
  const invite = useAtomCommand(fleet.invite, { reportFailure: false });
  const cancelInvitation = useAtomCommand(fleet.cancelInvitation, { reportFailure: false });
  const remove = useAtomCommand(fleet.remove, { reportFailure: false });
  const leave = useAtomCommand(fleet.leave, { reportFailure: false });
  const [invitation, setInvitation] = useState<FleetInvitation | null>(null);
  const [inviting, setInviting] = useState(false);
  const [joining, setJoining] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const joinButtonRef = useRef<HTMLButtonElement | null>(null);
  const canOpenComputers = useAtomValue(fleet.canOpenComputers, (result) =>
    AsyncResult.getOrElse(result, () => true),
  );
  const rows = fleetMemberRows(view, {
    connection: (id) => (connected.has(id) ? "connected" : saved.has(id) ? "saved" : null),
    deviceKey: null,
    canOpenComputers,
    onBase: isElectron && environmentId === primaryEnvironmentId,
  });
  const self = rows.find((row) => row.base);
  const computerLabel =
    environments.find((environment) => environment.environmentId === environmentId)?.label ??
    gt`This computer`;
  const pending = fleetPendingRemovals(view);
  // Starting the Fleet adds this computer, so only the others count as someone joining.
  const others = rows.filter((row) => !row.base);
  const [invitedWith, setInvitedWith] = useState<ReadonlySet<string>>(new Set());
  const joined = invitation === null ? undefined : others.find((row) => !invitedWith.has(row.key));

  const failed = (title: string, result: Parameters<typeof atomCommandFailureMessage>[0]) =>
    toastManager.add({ type: "error", title, description: atomCommandFailureMessage(result, m) });

  const addDevice = async () => {
    setInviting(true);
    const result = await invite({ environmentId, input: {} });
    setInviting(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) failed(gt`Could not add a device`, result);
      return;
    }
    setInvitedWith(new Set(others.map((row) => row.key)));
    setInvitation(result.value);
  };

  const closeInvitation = () => {
    if (invitation !== null && joined === undefined) {
      void cancelInvitation({ environmentId, input: { id: invitation.id } });
    }
    setInvitation(null);
  };

  const removeMember = async (row: FleetMemberRow) => {
    const confirmed = await requestConfirmDialog(
      gt`Remove ${{ member: row.label }} from your Fleet?
It loses access to every Fleet computer as each one hears about it. Work already running there keeps going.`,
      { variant: "destructive" },
    );
    if (confirmed !== true) return;
    setBusyKey(row.key);
    const result = await remove({ environmentId, input: { key: row.key } });
    setBusyKey(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      failed(gt`Could not remove ${{ member: row.label }}`, result);
    }
  };

  const leaveFleet = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Take ${{ computer: computerLabel }} out of your Fleet?
The other Fleet computers and devices lose access to it, and it loses access to them. To come back, join with a new invitation.`,
      { variant: "destructive" },
    );
    if (confirmed !== true) return;
    setBusyKey("leave");
    const result = await leave({ environmentId, input: {} });
    setBusyKey(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      failed(gt`Could not leave the Fleet`, result);
    }
  };

  const invitationDialog =
    invitation === null ? null : (
      <FleetInvitationDialog
        invitation={invitation}
        joined={joined?.label ?? null}
        onClose={closeInvitation}
        finalFocus={addButtonRef}
      />
    );
  const addButton = (variant: "default" | "outline") => (
    <Button
      ref={addButtonRef}
      size="sm"
      variant={variant}
      disabled={inviting}
      onClick={() => void addDevice()}
    >
      {inviting ? <Spinner aria-hidden /> : null}
      <T>Add device</T>
    </Button>
  );

  if (view.self === null) {
    return (
      <>
        <SettingsSection title={gt`Fleet`} hideTitle>
          <SettingsEmptyRow
            title={gt`Your computers aren't in a Fleet yet`}
            description={gt`Add a device to start your Fleet. Every computer you add later shows up everywhere, with no account.`}
            action={
              <>
                <Button
                  ref={joinButtonRef}
                  size="sm"
                  variant="ghost"
                  onClick={() => setJoining(true)}
                >
                  <T>Join a Fleet</T>
                </Button>
                {addButton("default")}
              </>
            }
          />
        </SettingsSection>
        {invitationDialog}
        {joining ? (
          <FleetJoinDialog
            environmentId={environmentId}
            computerLabel={computerLabel}
            finalFocus={joinButtonRef}
            onClose={() => setJoining(false)}
          />
        ) : null}
      </>
    );
  }

  const computers = rows.filter((row) => row.kind === "computer");
  const devices = rows.filter((row) => row.kind === "device");
  const statusLabel = (status: FleetMemberStatus | null) => {
    switch (status) {
      case "this-computer":
        return gt`This computer`;
      case "this-device":
        return gt`This device`;
      case "online":
        return gt`Online`;
      case "offline":
        return gt`Offline`;
      case "opening":
        return gt`Opening…`;
      case "needs-relay":
        return gt`Opens in the desktop app, or in this browser with supaterm relay-client`;
      case null:
        return undefined;
    }
  };
  const memberRow = (row: FleetMemberRow) => (
    <SettingsRow
      key={row.key}
      title={
        <span className="flex min-w-0 items-center gap-2">
          {row.kind === "computer" ? (
            <LaptopIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <SmartphoneIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 truncate">{row.label}</span>
        </span>
      }
      description={statusLabel(row.status)}
      control={
        row.base ? null : (
          <Button
            size="sm"
            variant="ghost-destructive"
            disabled={busyKey !== null}
            onClick={() => void removeMember(row)}
            aria-label={gt`Remove ${{ member: row.label }} from your Fleet`}
          >
            {busyKey === row.key ? <Spinner aria-hidden /> : null}
            <T>Remove</T>
          </Button>
        )
      }
    />
  );

  return (
    <>
      <SettingsSection
        title={gt`Computers`}
        description={gt`Each computer here opens on every Fleet device, and its agents can work on the others with your approval.`}
        headerAction={addButton("outline")}
      >
        {computers.map(memberRow)}
        {pending.map((removal) => (
          <SettingsGroupNote key={removal.key}>
            {gt`${{ member: removal.label }} was removed. Waiting for ${{
              computers: removal.waitingFor.join(", "),
            }} to confirm.`}
          </SettingsGroupNote>
        ))}
      </SettingsSection>
      {devices.length > 0 ? (
        <SettingsSection title={gt`Devices`}>{devices.map(memberRow)}</SettingsSection>
      ) : null}
      <SettingsSection title={gt`Leave`} hideTitle>
        <SettingsRow
          title={gt`Leave Fleet`}
          description={gt`Take ${{ computer: self?.label ?? computerLabel }} out of the Fleet. Its projects and files stay here.`}
          control={
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={busyKey !== null}
              onClick={() => void leaveFleet()}
            >
              {busyKey === "leave" ? <Spinner aria-hidden /> : null}
              <T>Leave Fleet</T>
            </Button>
          }
        />
      </SettingsSection>
      {invitationDialog}
    </>
  );
}
