import {
  type AppFleet,
  type AppFleetComputer,
  appFleetComputerAccessText,
  fleetConsentText,
  fleetMemberStatusDetail,
  fleetMemberStatusText,
  type FleetExit,
  fleetMemberActions,
} from "@supaterm/client-runtime/state/fleet";
import {
  atomCommandFailureMessage,
  type AtomCommandResult,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
} from "@supaterm/client-runtime/state/runtime";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import type { FleetEnrollmentId, FleetMember, FleetSelfStatus } from "@supaterm/contracts/fleet";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { EllipsisIcon } from "@supaterm/icons";
import * as Result from "effect/Result";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { type EnvironmentPresentation, useClientHostEnvironmentId } from "~/state/environments";
import {
  fleetEnvironment,
  forgetComputer,
  pairThisAppWithFleet,
  restoreComputer,
  signOut,
} from "~/state/fleet";
import { useAtomCommand } from "~/state/use-atom-command";
import { PairingFleetText } from "../PairingFleetText";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { EnvironmentRow } from "./EnvironmentRow";
import { FleetExitDialog, type FleetExitRequest } from "./FleetExitDialog";
import { savedBackendStatus } from "./SavedEnvironmentRows";
import { failureToast } from "./LinkedEnvironmentsSettings";

/** The connected computer that changes the fleet for this app, or null when none can. */
export interface FleetAuthority {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

const quiet = { reportFailure: false } as const;

/** A membership change can close the very connection it was sent over, and still have been made. */
const unanswered = (result: AtomCommandResult<unknown, unknown>) =>
  isAtomCommandOutcomeUnknown(result) || isAtomCommandInterrupted(result);

export function FleetGroupHeading({ children }: { readonly children: ReactNode }) {
  return (
    <h3 className="bg-muted/20 px-3 py-1.5 text-xs font-medium text-muted-foreground sm:px-4">
      {children}
    </h3>
  );
}

function Mark({ children }: { readonly children: ReactNode }) {
  return (
    <Badge variant="outline" size="sm">
      {children}
    </Badge>
  );
}

function RowMenu({
  label,
  busy,
  children,
}: {
  readonly label: string;
  readonly busy: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-lg"
            disabled={busy}
            aria-busy={busy}
            aria-label={gt`More actions for ${{ label }}`}
          />
        }
      >
        {busy ? <Spinner aria-hidden /> : <EllipsisIcon className="size-4" />}
      </MenuTrigger>
      <MenuPopup align="end">{children}</MenuPopup>
    </Menu>
  );
}

/** One row's commands: at most one runs at a time, and a failure names what did not happen. */
function useRowCommand() {
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const run = async (
    title: string,
    command: () => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    setBusy(true);
    const result = await command();
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result))
      failureToast(title, atomCommandFailureMessage(result, m), true);
  };
  return { busy, run };
}

/** Keeps its request while the dialog closes, so the question does not change on the way out. */
function useExit() {
  const [state, setState] = useState<{ request: FleetExitRequest; open: boolean } | null>(null);
  return {
    ask: (exit: FleetExit, label: string, run: FleetExitRequest["run"]) =>
      setState({ request: { exit, label, run }, open: true }),
    dialog:
      state === null ? null : (
        <FleetExitDialog
          request={state.request}
          open={state.open}
          onOpenChange={(open) => setState({ ...state, open })}
        />
      ),
  };
}

function memberMachineKind(
  os: FleetMember["os"],
  environment: EnvironmentPresentation | undefined,
): EnvironmentMachineKind {
  if (environment?.serverConfig) return resolveEnvironmentMachineKind(environment.serverConfig);
  if (os === undefined) return "server";
  return os === "linux" ? "linux" : "desktop";
}

export interface FleetComputerItem {
  readonly enrollmentId: FleetEnrollmentId;
  readonly environmentId: EnvironmentId | undefined;
  readonly label: string;
  readonly os?: FleetMember["os"];
  readonly status: FleetSelfStatus;
  readonly deniedHere?: FleetMember["deniedHere"];
}

export function FleetComputerRow({
  item,
  computer,
  environment,
  authority,
  canLeave,
  othersRemain,
}: {
  readonly item: FleetComputerItem;
  /** What this app does with it, when this app is in the fleet too. */
  readonly computer: AppFleetComputer | undefined;
  readonly environment: EnvironmentPresentation | undefined;
  readonly authority: FleetAuthority | null;
  /** This app is connected to it with full access, so it can take itself out. */
  readonly canLeave: boolean;
  readonly othersRemain: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const clientHostId = useClientHostEnvironmentId();
  const setEnabled = useAtomCommand(environmentCatalog.setEnabled, quiet);
  const forget = useAtomCommand(forgetComputer, quiet);
  const restore = useAtomCommand(restoreComputer, quiet);
  const allow = useAtomCommand(fleetEnvironment.allow, quiet);
  const leave = useAtomCommand(fleetEnvironment.leave, quiet);
  const remove = useAtomCommand(fleetEnvironment.remove, quiet);
  const { busy, run } = useRowCommand();
  const exit = useExit();
  const { environmentId, enrollmentId, status } = item;
  const label = environment?.label ?? item.label;
  const access = computer?.access;
  const gone = status === "removed" || status === "departed";

  const leaveFleet = async () => {
    if (environmentId === undefined) return null;
    const result = await leave({ environmentId, input: {} });
    if (unanswered(result)) {
      toastManager.add({
        type: "warning",
        title: gt`${{ computer: label }} stopped answering`,
        description: gt`It may have left already. Check again once it is connected.`,
      });
      return null;
    }
    if (result._tag === "Failure") return atomCommandFailureMessage(result, m);
    toastManager.add({
      type: "success",
      title: gt`${{ computer: label }} left the fleet`,
      ...(result.value.delivered || !othersRemain
        ? {}
        : {
            description: gt`The other computers still list it. That ends once one of them is reachable.`,
          }),
    });
    return null;
  };
  const removeFromFleet = async () => {
    if (authority === null) return null;
    const result = await remove({
      environmentId: authority.environmentId,
      input: { enrollmentId },
    });
    if (result._tag === "Failure") return atomCommandFailureMessage(result, m);
    toastManager.add({ type: "success", title: gt`Removed ${{ member: label }} from the fleet` });
    return null;
  };
  const removeFromDevice = async () => {
    if (environmentId === undefined) return null;
    const result = await forget(environmentId);
    return result._tag === "Failure" ? atomCommandFailureMessage(result, m) : null;
  };

  const connection =
    access === "on" && environment !== undefined && environment.connection.phase !== "connected"
      ? savedBackendStatus(environment)
      : null;
  const statusText =
    status !== "active"
      ? fleetMemberStatusText(status, m)
      : item.deniedHere && authority !== null
        ? gt`Blocked on ${{ computer: authority.label }}`
        : connection !== null
          ? m(connection.text)
          : access === undefined || access === "on" || access === "separate"
            ? null
            : appFleetComputerAccessText(access, m);
  const detail = fleetMemberStatusDetail(status, "computer", m);

  const actions = fleetMemberActions(
    {
      kind: "computer",
      status: status === "identity-lost" ? "active" : status,
      ...(item.deniedHere ? { deniedHere: true } : {}),
    },
    { access, canLeave, canRemove: authority !== null },
  );
  const turns = actions.find((action) => action === "turn-on" || action === "turn-off");
  const shows = actions.includes("restore");
  const deletes = actions.includes("forget");
  const allows = actions.includes("allow");
  const way = actions.find((action) => action === "leave" || action === "remove");
  return (
    <EnvironmentRow
      kind={memberMachineKind(item.os, environment)}
      label={label}
      dimmed={gone || access === "forgotten"}
      status={
        <>
          {environmentId !== undefined && environmentId === clientHostId ? (
            <Mark>
              <T>This computer</T>
            </Mark>
          ) : null}
          {statusText === null ? null : (
            <span
              className={
                connection?.tone === "error"
                  ? "text-xs text-destructive"
                  : "text-xs text-muted-foreground"
              }
            >
              {statusText}
            </span>
          )}
        </>
      }
      below={
        detail === null || status === "departed" ? null : (
          <p className="max-w-prose text-xs text-pretty text-muted-foreground">{detail}</p>
        )
      }
      detail={exit.dialog}
    >
      {actions.length > 0 ? (
        <RowMenu label={label} busy={busy}>
          {turns !== undefined && environmentId !== undefined ? (
            <MenuItem
              onClick={() =>
                void run(
                  turns === "turn-off"
                    ? gt`Could not turn off ${{ computer: label }}`
                    : gt`Could not turn on ${{ computer: label }}`,
                  () => setEnabled({ environmentId, enabled: turns === "turn-on" }),
                )
              }
            >
              {turns === "turn-off" ? gt`Turn off for this device` : gt`Turn on for this device`}
            </MenuItem>
          ) : null}
          {shows && environmentId !== undefined ? (
            <MenuItem
              onClick={() =>
                void run(gt`Could not show ${{ computer: label }}`, () => restore(environmentId))
              }
            >
              <T>Show on this device again</T>
            </MenuItem>
          ) : null}
          {allows && authority !== null ? (
            <MenuItem
              onClick={() =>
                void run(gt`Could not allow ${{ member: label }}`, () =>
                  allow({ environmentId: authority.environmentId, input: { enrollmentId } }),
                )
              }
            >
              {gt`Allow on ${{ computer: authority.label }}`}
            </MenuItem>
          ) : null}
          {deletes ? (
            <MenuItem onClick={() => exit.ask("remove-from-device", label, removeFromDevice)}>
              <T>Remove from this device…</T>
            </MenuItem>
          ) : null}
          {way === undefined ? null : (
            <>
              {actions.length > 1 ? <MenuSeparator /> : null}
              <MenuItem
                variant="destructive"
                onClick={() =>
                  way === "leave"
                    ? exit.ask("leave", label, leaveFleet)
                    : exit.ask("remove-computer", label, removeFromFleet)
                }
              >
                {way === "leave" ? gt`Leave fleet…` : gt`Remove from fleet…`}
              </MenuItem>
            </>
          )}
        </RowMenu>
      ) : null}
    </EnvironmentRow>
  );
}

export interface FleetAppItem {
  readonly enrollmentId: FleetEnrollmentId;
  readonly label: string;
  readonly status: FleetMember["status"];
  readonly deniedHere?: FleetMember["deniedHere"];
}

export function FleetAppRow({
  item,
  ownFleet,
  authority,
}: {
  readonly item: FleetAppItem;
  /** The fleet as this app holds it, when the row is this app. */
  readonly ownFleet: AppFleet | undefined;
  readonly authority: FleetAuthority | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const allow = useAtomCommand(fleetEnvironment.allow, quiet);
  const remove = useAtomCommand(fleetEnvironment.remove, quiet);
  const signOutHere = useAtomCommand(signOut, quiet);
  const { busy, run } = useRowCommand();
  const exit = useExit();
  const { enrollmentId, label, status } = item;
  const gone = status === "removed" || status === "departed";

  const signOutApp = async () => {
    if (authority === null) return null;
    const result = await remove({
      environmentId: authority.environmentId,
      input: { enrollmentId },
    });
    if (result._tag === "Failure") return atomCommandFailureMessage(result, m);
    toastManager.add({ type: "success", title: gt`Signed out ${{ app: label }}` });
    return null;
  };
  const signOutThisApp = async (fleet: AppFleet) => {
    const removed =
      authority === null || gone
        ? null
        : await remove({ environmentId: authority.environmentId, input: { enrollmentId } });
    const unknown = removed !== null && unanswered(removed);
    if (removed?._tag === "Failure" && !unknown) return atomCommandFailureMessage(removed, m);
    const result = await signOutHere(fleet.fleetId);
    if (result._tag === "Failure") return atomCommandFailureMessage(result, m);
    toastManager.add({
      type: unknown ? "warning" : "success",
      title: gt`Signed out of the fleet`,
      ...(unknown && authority !== null
        ? {
            description: gt`${{ computer: authority.label }} did not confirm it. Check in another app that this one is gone from Fleet.`,
          }
        : {}),
    });
    return null;
  };

  const detail = fleetMemberStatusDetail(status, "app", m);
  const isThisApp = ownFleet !== undefined;
  const actions = fleetMemberActions(
    { kind: "app", status, ...(item.deniedHere ? { deniedHere: true } : {}) },
    { canLeave: false, canRemove: authority !== null, isThisApp },
  );
  const allows = actions.includes("allow");
  // This app can always take itself out here, even with no computer to tell.
  const signsOut = isThisApp || actions.includes("sign-out");
  const way = !isThisApp
    ? "sign-out-app"
    : authority === null && !gone
      ? "sign-out-here-only"
      : "sign-out-this-app";
  return (
    <EnvironmentRow
      kind="app"
      label={label}
      dimmed={gone && ownFleet === undefined}
      status={
        <>
          {ownFleet === undefined || label === gt`This app` ? null : (
            <Mark>
              <T>This app</T>
            </Mark>
          )}
          {status === "active" && !(item.deniedHere && authority !== null) ? null : (
            <span className="text-xs text-muted-foreground">
              {status !== "active" || authority === null
                ? fleetMemberStatusText(status, m)
                : gt`Blocked on ${{ computer: authority.label }}`}
            </span>
          )}
        </>
      }
      below={
        detail === null || (gone && ownFleet === undefined) ? null : (
          <p className="max-w-prose text-xs text-pretty text-muted-foreground">{detail}</p>
        )
      }
      detail={exit.dialog}
    >
      {allows || signsOut ? (
        <RowMenu label={label} busy={busy}>
          {allows && authority !== null ? (
            <>
              <MenuItem
                onClick={() =>
                  void run(gt`Could not allow ${{ member: label }}`, () =>
                    allow({ environmentId: authority.environmentId, input: { enrollmentId } }),
                  )
                }
              >
                {gt`Allow on ${{ computer: authority.label }}`}
              </MenuItem>
              {signsOut ? <MenuSeparator /> : null}
            </>
          ) : null}
          {signsOut ? (
            <MenuItem
              variant="destructive"
              onClick={() =>
                exit.ask(
                  way,
                  label,
                  ownFleet === undefined ? signOutApp : () => signOutThisApp(ownFleet),
                )
              }
            >
              <T>Sign out…</T>
            </MenuItem>
          ) : null}
        </RowMenu>
      ) : null}
    </EnvironmentRow>
  );
}

/** This app uses a computer of the fleet but was never paired with the fleet itself. */
export function PairThisAppRow({ authority }: { readonly authority: FleetAuthority }) {
  const gt = useGT();
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const pair = async () => {
    setBusy(true);
    const paired = await pairThisAppWithFleet(authority.environmentId);
    setBusy(false);
    if (Result.isFailure(paired)) {
      failureToast(
        gt`Could not pair this app`,
        errorDisplayMessage(paired.failure, m) ?? String(paired.failure),
        true,
      );
      return;
    }
    const { fleet } = paired.success;
    if (fleet === undefined) return;
    toastManager.add(
      stackedThreadToast({
        type: fleet._tag === "joined" ? "success" : "warning",
        title: fleet._tag === "joined" ? gt`App paired` : gt`This app is not in the fleet`,
        description: <PairingFleetText outcome={fleet} />,
      }),
    );
  };
  return (
    <EnvironmentRow
      kind="app"
      label={gt`This app`}
      status={gt`Not in the fleet`}
      stackOnNarrow
      below={
        <p className="max-w-prose text-xs text-pretty text-muted-foreground">
          {fleetConsentText("app", m)}
        </p>
      }
    >
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        aria-busy={busy}
        onClick={() => void pair()}
      >
        {busy ? gt`Pairing…` : gt`Pair this app`}
      </Button>
    </EnvironmentRow>
  );
}
