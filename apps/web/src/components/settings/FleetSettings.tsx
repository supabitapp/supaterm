import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type AppFleet,
  fleetAnswering,
  fleetMemberStatusDetail,
  fleetSelfExit,
  groupFleetMembers,
} from "@supaterm/client-runtime/state/fleet";
import { atomCommandFailureMessage } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetMember, FleetState } from "@supaterm/contracts/fleet";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { PlusIcon } from "@supaterm/icons";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { type EnvironmentPresentation, useEnvironments } from "~/state/environments";
import {
  appFleetsAtom,
  type FleetComputerView,
  fleetEnvironment,
  pairDeviceRequestAtom,
  useFleetComputerViews,
} from "~/state/fleet";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "../../textDirection";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { AddFleetComputerDialog } from "./AddFleetComputerDialog";
import { EnvironmentRow } from "./EnvironmentRow";
import { FleetExitDialog } from "./FleetExitDialog";
import {
  FleetAppRow,
  type FleetAuthority,
  FleetComputerRow,
  FleetGroupHeading,
  PairThisAppRow,
} from "./FleetMembers";
import { JoinFleetDialog } from "./JoinFleetDialog";
import { failureToast } from "./LinkedEnvironmentsSettings";
import { SettingsDisclosure } from "./SettingsDisclosure";
import {
  SettingsEmptyRow,
  SettingsGroupNote,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const quiet = { reportFailure: false } as const;

interface JoinedView extends FleetComputerView {
  readonly fleet: FleetState;
}

export function FleetSection() {
  const gt = useGT();
  const search = useSearchableSetting()("fleet");
  const navigate = useNavigate();
  const views = useFleetComputerViews();
  const appFleets = useAtomValue(appFleetsAtom);
  const requestPairing = useAtomSet(pairDeviceRequestAtom);
  const previewInvitation = useAtomCommand(fleetEnvironment.previewInvitation, quiet);
  const join = useAtomCommand(fleetEnvironment.join, quiet);
  const [pickedId, setPickedId] = useState<EnvironmentId | null>(null);
  const [adding, setAdding] = useState(false);
  const [joining, setJoining] = useState<{ view: FleetComputerView; open: boolean } | null>(null);
  if (views.length === 0 && appFleets.length === 0) return null;

  const joined = views.flatMap((view): ReadonlyArray<JoinedView> => {
    const fleet = view.snapshot?.fleet;
    return fleet ? [{ ...view, fleet }] : [];
  });
  const stuck = joined.filter(({ fleet }) => fleetSelfExit(fleet.selfStatus) !== null);
  const answering = fleetAnswering(
    joined.filter(({ fleet }) => fleetSelfExit(fleet.selfStatus) === null),
  );
  const free = views.filter(({ snapshot }) => snapshot !== null && snapshot.fleet === null);
  const pending = views.some(({ snapshot, error }) => snapshot === null && error === null);
  const pick = <V extends FleetComputerView>(choices: ReadonlyArray<V>): V | undefined =>
    choices.find(({ environment }) => environment.environmentId === pickedId) ?? choices[0];
  const shown = pick(answering);
  // While a computer has yet to answer, one in no fleet is not proof that there is none.
  const fresh = shown === undefined && !pending ? pick(free) : undefined;
  const unheard = pending
    ? []
    : appFleets.filter(({ fleetId }) => !answering.some(({ fleet }) => fleet.fleetId === fleetId));
  const active = shown?.fleet.selfStatus === "active" && shown.snapshot?.disabled === undefined;
  const shownId = shown?.environment.environmentId;
  return (
    <SettingsSection
      id={search.id}
      title={search.title}
      headerAction={
        shown === undefined ? null : (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <ComputerSelect views={answering} value={shown} onChange={setPickedId} />
            {active && shownId !== undefined ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    requestPairing(shownId);
                    void navigate({
                      to: "/settings/access",
                      state: { settingsAccessEnvironmentId: shownId },
                    });
                  }}
                >
                  <T>Pair app</T>
                </Button>
                <Button size="sm" onClick={() => setAdding(true)}>
                  <PlusIcon aria-hidden />
                  <T>Add computer</T>
                </Button>
              </>
            ) : null}
          </div>
        )
      }
    >
      {stuck.map((view) => (
        <StuckComputerRow key={view.environment.environmentId} view={view} />
      ))}
      {shown === undefined ? null : (
        <FleetMembers
          key={shown.fleet.fleetId}
          view={shown}
          connected={joined}
          appFleet={appFleets.find(({ fleetId }) => fleetId === shown.fleet.fleetId)}
        />
      )}
      {unheard.map((fleet) => (
        <AppFleetMembers key={fleet.fleetId} fleet={fleet} />
      ))}
      {fresh === undefined ? null : (
        <NoFleetRow
          view={fresh}
          select={<ComputerSelect views={free} value={fresh} onChange={setPickedId} />}
          onJoin={() => setJoining({ view: fresh, open: true })}
        />
      )}
      {views.map(({ environment, snapshot, error, retry }) =>
        snapshot !== null || error === null ? null : (
          <SettingsRow
            key={environment.environmentId}
            title={gt`Could not load the fleet from ${{ computer: environment.label }}`}
            description={error}
            control={
              <Button size="sm" variant="outline" onClick={retry}>
                <T>Retry</T>
              </Button>
            }
          />
        ),
      )}
      {pending && shown === undefined ? (
        <SettingsRow title={gt`Loading the fleet…`} role="status" />
      ) : null}
      {shown === undefined ? null : (
        <AddFleetComputerDialog
          inviter={shown.environment}
          fleet={shown.fleet}
          candidates={free.flatMap(({ environment, snapshot }) =>
            snapshot?.disabled === undefined ? [environment] : [],
          )}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
      {joining === null ? null : (
        <JoinFleetDialog
          key={joining.view.environment.environmentId}
          computer={joining.view.environment.label}
          previewInvitation={(invitation) =>
            previewInvitation({
              environmentId: joining.view.environment.environmentId,
              input: { invitation },
            })
          }
          join={(invitation) =>
            join({
              environmentId: joining.view.environment.environmentId,
              input: { invitation },
            })
          }
          open={joining.open}
          onOpenChange={(open) => setJoining({ ...joining, open })}
        />
      )}
    </SettingsSection>
  );
}

/** Says which computer the section speaks for, only when there is a choice. */
function ComputerSelect({
  views,
  value,
  onChange,
}: {
  readonly views: ReadonlyArray<FleetComputerView>;
  readonly value: FleetComputerView;
  readonly onChange: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  if (views.length < 2) return null;
  return (
    <Select
      value={value.environment.environmentId}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger size="sm" className="w-auto max-w-48 min-w-0" aria-label={gt`Computer`}>
        <SelectValue>
          <span className="truncate" dir={textDirection(value.environment.label)}>
            {value.environment.label}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {views.map(({ environment }) => (
          <SelectItem
            hideIndicator
            key={environment.environmentId}
            value={environment.environmentId}
          >
            <span className="flex min-w-0 items-center gap-2">
              <EnvironmentMachineIcon
                aria-hidden
                kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                className="size-3.5 shrink-0"
              />
              <span className="min-w-0 truncate" dir={textDirection(environment.label)}>
                {environment.label}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function NoFleetRow({
  view: { environment, snapshot },
  select,
  onJoin,
}: {
  readonly view: FleetComputerView;
  readonly select: ReactNode;
  readonly onJoin: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const create = useAtomCommand(fleetEnvironment.create, quiet);
  const [creating, setCreating] = useState(false);
  const { environmentId, label } = environment;
  const createFleet = async () => {
    setCreating(true);
    const result = await create({ environmentId, input: {} });
    setCreating(false);
    if (result._tag === "Failure") {
      failureToast(gt`Could not create a fleet`, atomCommandFailureMessage(result, m), true);
      return;
    }
    toastManager.add({
      type: "success",
      title: gt`Fleet created`,
      description: gt`${{ computer: label }} is its first computer. Add the others next.`,
    });
  };
  const disabled = snapshot?.disabled;
  return (
    <SettingsEmptyRow
      title={gt`${{ computer: label }} is not in a fleet`}
      description={
        disabled ??
        gt`Put your own computers in a fleet. Each app then pairs once and reaches all of them, and agents on one can work on the others.`
      }
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {select}
          {disabled === undefined ? (
            <>
              <Button size="sm" variant="outline" disabled={creating} onClick={onJoin}>
                <T>Join a fleet</T>
              </Button>
              <Button
                size="sm"
                disabled={creating}
                aria-busy={creating}
                onClick={() => void createFleet()}
              >
                {creating ? gt`Creating…` : gt`Create fleet`}
              </Button>
            </>
          ) : null}
        </div>
      }
    />
  );
}

/** A computer whose membership no longer works, with the one step that lets it join again. */
function StuckComputerRow({ view: { environment, fleet } }: { readonly view: JoinedView }) {
  const gt = useGT();
  const m = useMessages();
  const leave = useAtomCommand(fleetEnvironment.leave, quiet);
  const forget = useAtomCommand(fleetEnvironment.forget, quiet);
  const [open, setOpen] = useState(false);
  const { environmentId, label } = environment;
  const exit = fleetSelfExit(fleet.selfStatus) ?? "forget-fleet";
  return (
    <EnvironmentRow
      kind={resolveEnvironmentMachineKind(environment.serverConfig)}
      label={label}
      stackOnNarrow
      below={
        <p className="max-w-prose text-xs text-pretty text-muted-foreground">
          {fleetMemberStatusDetail(fleet.selfStatus, "computer", m)}
        </p>
      }
      detail={
        <FleetExitDialog
          request={{
            exit,
            label,
            run: async () => {
              const result = await (exit === "leave" ? leave : forget)({
                environmentId,
                input: {},
              });
              return result._tag === "Failure" ? atomCommandFailureMessage(result, m) : null;
            },
          }}
          open={open}
          onOpenChange={setOpen}
        />
      }
    >
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {exit === "leave" ? gt`Leave fleet…` : gt`Forget fleet…`}
      </Button>
    </EnvironmentRow>
  );
}

function FleetMembers({
  view: { environment, fleet, snapshot },
  connected,
  appFleet,
}: {
  readonly view: JoinedView;
  /** Every connected computer that is in a fleet, this one included. */
  readonly connected: ReadonlyArray<JoinedView>;
  readonly appFleet: AppFleet | undefined;
}) {
  const gt = useGT();
  const { presentationById, environments } = useEnvironments();
  const authority: FleetAuthority = {
    environmentId: environment.environmentId,
    label: environment.label,
  };
  const acts = fleet.selfStatus === "active" ? authority : null;
  const { computers, apps, former } = groupFleetMembers(fleet.members, [
    fleet.self,
    ...(appFleet === undefined ? [] : [appFleet.enrollmentId]),
  ]);
  const activeComputers = computers.filter(({ status }) => status === "active").length;
  const environmentOf = ({ environmentId }: FleetMember): EnvironmentPresentation | undefined =>
    environmentId === undefined || !presentationById.has(environmentId)
      ? undefined
      : environments.find((candidate) => candidate.environmentId === environmentId);
  const thisAppIn = apps.some(({ enrollmentId }) => enrollmentId === appFleet?.enrollmentId);
  const row = (member: FleetMember) =>
    member.kind === "app" ? (
      <FleetAppRow
        key={member.enrollmentId}
        item={member}
        ownFleet={member.enrollmentId === appFleet?.enrollmentId ? appFleet : undefined}
        authority={acts}
      />
    ) : (
      <FleetComputerRow
        key={member.enrollmentId}
        item={{
          ...member,
          environmentId: member.environmentId,
          status: member.enrollmentId === fleet.self ? fleet.selfStatus : member.status,
        }}
        computer={appFleet?.computers.find(
          ({ enrollmentId }) => enrollmentId === member.enrollmentId,
        )}
        environment={environmentOf(member)}
        authority={acts}
        canLeave={connected.some((other) => other.fleet.self === member.enrollmentId)}
        othersRemain={activeComputers > 1}
      />
    );
  return (
    <>
      {snapshot?.disabled === undefined ? null : (
        <SettingsGroupNote>{snapshot.disabled}</SettingsGroupNote>
      )}
      <FleetGroupHeading>
        <T>Computers</T>
      </FleetGroupHeading>
      {computers.map(row)}
      <FleetGroupHeading>
        <T>Apps</T>
      </FleetGroupHeading>
      {apps.map(row)}
      {thisAppIn || acts === null || snapshot?.disabled !== undefined ? null : (
        <PairThisAppRow authority={acts} />
      )}
      {former.length === 0 ? null : (
        <SettingsDisclosure
          id="fleet-former"
          title={gt({ context: "computers and apps that used to be in the fleet" })`Former`}
          summary={String(former.length)}
        >
          {former.map(row)}
        </SettingsDisclosure>
      )}
    </>
  );
}

/** The fleet as this app remembers it, while none of its computers can be asked. */
function AppFleetMembers({ fleet }: { readonly fleet: AppFleet }) {
  const gt = useGT();
  const { environments } = useEnvironments();
  return (
    <>
      {fleet.status === "active" ? (
        <SettingsGroupNote>
          <T>
            No computer in this fleet can answer right now, so this is what the app last knew. Turn
            one on to change the fleet.
          </T>
        </SettingsGroupNote>
      ) : null}
      {fleet.computers.length === 0 ? null : (
        <FleetGroupHeading>
          <T>Computers</T>
        </FleetGroupHeading>
      )}
      {fleet.computers.map((computer) => (
        <FleetComputerRow
          key={computer.enrollmentId}
          item={computer}
          computer={computer}
          environment={environments.find(
            ({ environmentId }) => environmentId === computer.environmentId,
          )}
          authority={null}
          canLeave={false}
          othersRemain={false}
        />
      ))}
      <FleetGroupHeading>
        <T>Apps</T>
      </FleetGroupHeading>
      <FleetAppRow
        item={{ enrollmentId: fleet.enrollmentId, label: gt`This app`, status: fleet.status }}
        ownFleet={fleet}
        authority={null}
      />
    </>
  );
}
