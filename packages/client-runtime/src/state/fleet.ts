import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type {
  FleetEnrollmentId,
  FleetId,
  FleetInvitation,
  FleetMember,
  FleetMemberKind,
  FleetMemberStatus,
  FleetSelfStatus,
  FleetSnapshot,
} from "@supaterm/contracts/fleet";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import { displayPairingWords } from "@supaterm/shared/iroh/protocol";
import { buildPairingUrl } from "@supaterm/shared/remote";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { mSource, msg, part, plural, type M } from "gt-i18n";

import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import { AVAILABLE_CONNECTION_STATE, type SupervisorConnectionState } from "../connection/model.ts";
import type { PairingFleetOutcome } from "../connection/onboarding.ts";
import {
  type EnvironmentConnectionPhase,
  presentConnectionState,
} from "../connection/presentation.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { connectionRoutes, isFleetRoute } from "../connection/routes.ts";
import { FleetApps } from "../fleet/apps.ts";
import type { HeldFleet } from "../fleet/document.ts";
import { fleetComputers } from "../fleet/plan.ts";
import { FleetRecords, type HeldFleets } from "../fleet/records.ts";
import type { LinkableMachine } from "../linkRequest.ts";
import type { EnvironmentCatalogState } from "./connections.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  createRuntimeCommand,
} from "./runtime.ts";

export type { PairingFleetOutcome, PairingOutcome } from "../connection/onboarding.ts";

/** One computer's own view of its fleet, and what a person can ask of it. */
export function createFleetEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const snapshots = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:fleet:snapshot",
    tag: WS_METHODS.fleetSubscribe,
    idleTtlMs: 0,
  });
  const scheduler = createAtomCommandScheduler();
  // Membership changes build on each other, so one computer takes them in turn.
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { readonly environmentId: EnvironmentId }) => environmentId,
  };
  return {
    /** Follows the computer's `FleetSnapshot` while a screen reads it. */
    fleetSnapshot: (environmentId: EnvironmentId) => snapshots({ environmentId, input: {} }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:fleet:create",
      tag: WS_METHODS.fleetCreate,
      scheduler,
      concurrency,
    }),
    /** The answer is a credential. Never cache it. */
    invite: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:fleet:invite",
      tag: WS_METHODS.fleetInvite,
    }),
    previewInvitation: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:fleet:preview-invitation",
      tag: WS_METHODS.fleetPreviewInvitation,
    }),
    join: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:fleet:join",
      tag: WS_METHODS.fleetJoin,
      scheduler,
      concurrency,
    }),
    leave: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:fleet:leave",
      tag: WS_METHODS.fleetLeave,
      scheduler,
      concurrency,
    }),
    /** Drops the computer's membership without telling the others, for a lost signing key. */
    forget: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:fleet:forget",
      tag: WS_METHODS.fleetForget,
      scheduler,
      concurrency,
    }),
    /** Removes a computer or app from the whole fleet. */
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:fleet:remove",
      tag: WS_METHODS.fleetRemove,
      scheduler,
      concurrency,
    }),
    /** Lets back in a member someone had revoked on this one computer. */
    allow: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:fleet:allow",
      tag: WS_METHODS.fleetAllow,
      scheduler,
      concurrency,
    }),
  };
}

/** What this app does with a computer of its fleet. */
export type AppFleetComputerAccess =
  /** Connects through the fleet. */
  | "on"
  /** Listed, and never connected until the user turns it on. */
  | "off"
  /** Out of sight with its drafts kept, because its membership or this app's is not active. */
  | "hidden"
  /** The user removed it from this app. */
  | "forgotten"
  /** This app reaches it another way: paired by hand, or as its own machine. */
  | "separate"
  /** It advertises no address this app may use. */
  | "no-address";

export interface AppFleetComputer {
  readonly fleetId: FleetId;
  readonly enrollmentId: FleetEnrollmentId;
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly os?: FleetMember["os"];
  readonly status: FleetMemberStatus;
  readonly joinedAt: number;
  readonly access: AppFleetComputerAccess;
  /** Null for a computer this app keeps no connection to. */
  readonly connection: EnvironmentConnectionPhase | null;
}

export interface AppFleet {
  readonly fleetId: FleetId;
  /** This app's own enrollment, to find it among a computer's `FleetMember`s. */
  readonly enrollmentId: FleetEnrollmentId;
  readonly status: FleetMemberStatus;
  readonly computers: ReadonlyArray<AppFleetComputer>;
}

const NO_APP_FLEETS: ReadonlyArray<AppFleet> = [];
const NO_HELD_FLEETS: HeldFleets = new Map();
const NO_ENTRIES: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry> = new Map();

const ACCESS_ORDER: Record<AppFleetComputerAccess, number> = {
  on: 0,
  separate: 0,
  off: 1,
  "no-address": 2,
  hidden: 3,
  forgotten: 4,
};

/** Computers in use first, then the ones switched off, then the ones out of sight. By name within each. */
export const sortAppFleetComputers = (
  computers: ReadonlyArray<AppFleetComputer>,
): ReadonlyArray<AppFleetComputer> =>
  [...computers].sort(
    (left, right) =>
      ACCESS_ORDER[left.access] - ACCESS_ORDER[right.access] ||
      left.label.localeCompare(right.label) ||
      (left.enrollmentId < right.enrollmentId ? -1 : 1),
  );

function presentAppFleet(
  fleet: HeldFleet,
  entries: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>,
  hidden: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>,
  connection: (environmentId: EnvironmentId) => SupervisorConnectionState,
): AppFleet {
  const computers = new Map<EnvironmentId, AppFleetComputer>();
  for (const { subject, status, joinedAt } of fleetComputers(fleet)) {
    const { environmentId, enrollmentId } = subject;
    const entry = entries.get(environmentId);
    const kept = hidden.get(environmentId);
    const gone = status === "removed" || status === "departed";
    // What is saved for a computer that left is still the user's to delete.
    if (gone && kept === undefined) continue;
    const current = computers.get(environmentId);
    if (current !== undefined && (gone || (current.status === "active" && status !== "active")))
      continue;
    const profile = fleet.profiles.get(enrollmentId)?.body;
    const access = ((): AppFleetComputerAccess => {
      if (entry !== undefined) {
        if (!connectionRoutes(entry).every(isFleetRoute)) return "separate";
        return entry.enabled ? "on" : "off";
      }
      if (fleet.forgotten.has(environmentId)) return "forgotten";
      return kept !== undefined || status !== "active" ? "hidden" : "no-address";
    })();
    computers.set(environmentId, {
      fleetId: fleet.fleetId,
      enrollmentId,
      environmentId,
      label: (entry ?? kept)?.target.label ?? profile?.label ?? environmentId,
      ...(profile?.os === undefined ? {} : { os: profile.os }),
      status,
      joinedAt,
      access,
      connection:
        entry?.enabled === true ? presentConnectionState(connection(environmentId)).phase : null,
    });
  }
  return {
    fleetId: fleet.fleetId,
    enrollmentId: fleet.app.enrollmentId,
    status: fleet.members.get(fleet.app.enrollmentId)?.status ?? "unapproved",
    computers: sortAppFleetComputers([...computers.values()]),
  };
}

/** The fleets this app itself is in, as this device sees them, and what the user can change here. */
export function createAppFleetAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | FleetRecords | FleetApps | R, E>,
  catalog: {
    readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
    readonly stateAtom: (
      environmentId: EnvironmentId,
    ) => Atom.Atom<AsyncResult.AsyncResult<SupervisorConnectionState, unknown>>;
  },
) {
  const heldAtom = runtime.atom(
    Stream.unwrap(Effect.map(FleetRecords, ({ fleets }) => SubscriptionRef.changes(fleets))),
    { initialValue: NO_HELD_FLEETS },
  );
  const hiddenAtom = runtime.atom(
    Stream.unwrap(
      Effect.map(EnvironmentRegistry, ({ hiddenEntries }) =>
        SubscriptionRef.changes(hiddenEntries),
      ),
    ),
    { initialValue: NO_ENTRIES },
  );
  /** Empty while this app is in no fleet. */
  const appFleetsAtom = Atom.make((get): ReadonlyArray<AppFleet> => {
    const held = AsyncResult.getOrElse(get(heldAtom), () => NO_HELD_FLEETS);
    if (held.size === 0) return NO_APP_FLEETS;
    const { entries } = get(catalog.catalogValueAtom);
    const hidden = AsyncResult.getOrElse(get(hiddenAtom), () => NO_ENTRIES);
    const connection = (environmentId: EnvironmentId) =>
      AsyncResult.getOrElse(
        get(catalog.stateAtom(environmentId)),
        () => AVAILABLE_CONNECTION_STATE,
      );
    return [...held.values()].flatMap((fleet) =>
      fleet.signingOut ? [] : [presentAppFleet(fleet, entries, hidden, connection)],
    );
  }).pipe(Atom.withLabel("app-fleets"));
  const scheduler = createAtomCommandScheduler();
  const concurrency = { mode: "serial" as const, key: () => "app-fleets" };
  return {
    appFleetsAtom,
    /** Deletes what this app saved for a computer and stops listing it. The fleet keeps it. */
    forgetComputer: createRuntimeCommand(runtime, {
      label: "app-fleets:forget-computer",
      scheduler,
      concurrency,
      execute: (environmentId: EnvironmentId) =>
        EnvironmentRegistry.pipe(
          Effect.flatMap((registry) => registry.remove(environmentId)),
          // A computer without an address was never saved, and is off the list all the same.
          Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }),
        ),
    }),
    /** Lists a forgotten computer again, switched off. */
    restoreComputer: createRuntimeCommand(runtime, {
      label: "app-fleets:restore-computer",
      scheduler,
      concurrency,
      execute: (environmentId: EnvironmentId) =>
        FleetApps.pipe(Effect.flatMap((fleets) => fleets.restoreComputer(environmentId))),
    }),
    /**
     * Removes the fleet's computers, its records and this app's key from this device. The fleet
     * still lists the app until someone removes it on a computer.
     */
    signOut: createRuntimeCommand(runtime, {
      label: "app-fleets:sign-out",
      scheduler,
      concurrency,
      execute: (fleetId: FleetId) =>
        FleetApps.pipe(Effect.flatMap((fleets) => fleets.signOut(fleetId))),
    }),
  };
}

const MEMBER_STATUS_TEXT: Record<FleetSelfStatus, string> = {
  active: msg("In the fleet"),
  suspended: msg("On hold"),
  unapproved: msg("Not approved"),
  removed: msg("Removed"),
  departed: msg("Left the fleet"),
  "identity-lost": msg("Lost its fleet key"),
};

export const fleetMemberStatusText = (status: FleetSelfStatus, resolve: M = mSource): string =>
  resolve(MEMBER_STATUS_TEXT[status]);

/** What a status means for the person reading it, or null when nothing needs saying. */
export function fleetMemberStatusDetail(
  status: FleetSelfStatus,
  kind: FleetMemberKind,
  resolve: M = mSource,
): string | null {
  switch (status) {
    case "active":
      return null;
    case "suspended":
      return resolve(
        msg(
          "Two computers were removed at the same time by each other, so access is on hold. It comes back by itself if that is settled.",
        ),
      );
    case "unapproved":
      return resolve(
        kind === "computer"
          ? msg("The approval it joined with no longer counts. Add this computer again.")
          : msg("The approval it joined with no longer counts. Pair this app again."),
      );
    case "removed":
      return resolve(
        kind === "computer"
          ? msg("Someone removed this computer from the fleet.")
          : msg("Someone removed this app from the fleet."),
      );
    case "departed":
      return resolve(msg("This computer left the fleet."));
    case "identity-lost":
      return resolve(
        msg(
          "Its fleet key is missing, so it can't act as a member. Forget the fleet on it, then add it again.",
        ),
      );
  }
}

const COMPUTER_ACCESS_TEXT: Record<AppFleetComputerAccess, string> = {
  on: msg("On"),
  off: msg("Off on this app"),
  hidden: msg("Hidden for now"),
  forgotten: msg("Removed from this app"),
  separate: msg("Connected separately"),
  "no-address": msg("No address this app can use"),
};

export const appFleetComputerAccessText = (
  access: AppFleetComputerAccess,
  resolve: M = mSource,
): string => resolve(COMPUTER_ACCESS_TEXT[access]);

export interface FleetMemberGroups {
  readonly computers: ReadonlyArray<FleetMember>;
  readonly apps: ReadonlyArray<FleetMember>;
  /** Removed or departed, kept because their records are. */
  readonly former: ReadonlyArray<FleetMember>;
}

/** A computer's member list in the order clients show it. `first` names members to lead with. */
export function groupFleetMembers(
  members: ReadonlyArray<FleetMember>,
  first: ReadonlyArray<FleetEnrollmentId> = [],
): FleetMemberGroups {
  const rank = ({ enrollmentId }: FleetMember) => {
    const index = first.indexOf(enrollmentId);
    return index === -1 ? first.length : index;
  };
  const sorted = [...members].sort(
    (left, right) =>
      rank(left) - rank(right) ||
      left.label.localeCompare(right.label) ||
      left.joinedAt - right.joinedAt ||
      (left.enrollmentId < right.enrollmentId ? -1 : 1),
  );
  const isFormer = ({ status }: FleetMember) => status === "removed" || status === "departed";
  const current = sorted.filter((member) => !isFormer(member));
  return {
    computers: current.filter(({ kind }) => kind === "computer"),
    apps: current.filter(({ kind }) => kind === "app"),
    former: sorted.filter(isFormer),
  };
}

/**
 * What to say after pairing, or null for a link that had nothing to do with a fleet. The count
 * grows as the records arrive, so read `fleets` live.
 */
export function pairingFleetText(
  outcome: PairingFleetOutcome | undefined,
  fleets: ReadonlyArray<AppFleet>,
  resolve: M = mSource,
): string | null {
  if (outcome === undefined) return null;
  if (outcome._tag === "joined") {
    const count =
      fleets
        .find(({ fleetId }) => fleetId === outcome.fleetId)
        ?.computers.filter(({ status }) => status === "active").length ?? 1;
    return resolve(
      msg`${plural(
        { count },
        {
          one: part`This app joined your fleet of ${{ count }} computer.`,
          other: part`This app joined your fleet of ${{ count }} computers.`,
        },
      )}`,
    );
  }
  switch (outcome.reason) {
    case "app-key-unavailable":
      return resolve(
        msg(
          "This app paired with this computer only. It has no protected place to keep a fleet key.",
        ),
      );
    case "computer-too-old":
      return resolve(
        msg(
          "This app paired with this computer only. Update Supaterm there to pair with the whole fleet.",
        ),
      );
  }
}

const CONSENT_TEXT: Record<FleetMemberKind, string> = {
  computer: msg(
    "Computers in a fleet have full access to each other. Agents on any of them can work on the others, and every app paired with the fleet can use this computer.",
  ),
  app: msg("This app gets full access to every computer in the fleet, including ones added later."),
};

/** What someone agrees to by adding a computer or an app. Show it before they can. */
export const fleetConsentText = (kind: FleetMemberKind, resolve: M = mSource): string =>
  resolve(CONSENT_TEXT[kind]);

/** Every way something stops being in a fleet, or stops being listed here. */
export type FleetExit =
  /** The computer itself leaves. Final, so it is preferred over `remove-computer`. */
  | "leave"
  | "remove-computer"
  | "sign-out-app"
  | "sign-out-this-app"
  /** No computer of the fleet is connected to hear that this app left. */
  | "sign-out-here-only"
  | "forget-fleet"
  /** Only this app stops listing the computer. */
  | "remove-from-device";

/** What to ask before an exit, naming what stays. */
export function fleetExitText(
  exit: FleetExit,
  label: string,
  resolve: M = mSource,
): { readonly title: string; readonly description: string; readonly action: string } {
  switch (exit) {
    case "leave":
    case "remove-computer":
      return {
        title:
          exit === "leave"
            ? resolve(msg`Take ${{ computer: label }} out of the fleet?`)
            : resolve(msg`Remove ${{ computer: label }} from the fleet?`),
        description: resolve(
          msg`${{ computer: label }} and the rest of the fleet lose access to each other. Its projects and threads stay on it, and separate links and pairings keep working. A computer that is asleep applies this when it wakes.`,
        ),
        action: exit === "leave" ? resolve(msg("Leave fleet")) : resolve(msg("Remove from fleet")),
      };
    case "sign-out-app":
      return {
        title: resolve(msg`Sign out ${{ app: label }}?`),
        description: resolve(
          msg`${{ app: label }} loses access to every computer in the fleet. Projects and threads stay on the computers, and separate pairings keep working. A computer that is asleep applies this when it wakes.`,
        ),
        action: resolve(msg("Sign out")),
      };
    case "sign-out-this-app":
      return {
        title: resolve(msg("Sign out this app?")),
        description: resolve(
          msg(
            "This app loses access to every computer in the fleet and deletes what it saved for them. Projects and threads stay on the computers, and separate pairings keep working. A computer that is asleep applies this when it wakes.",
          ),
        ),
        action: resolve(msg("Sign out")),
      };
    case "sign-out-here-only":
      return {
        title: resolve(msg("Sign out this app?")),
        description: resolve(
          msg(
            "This app deletes what it saved for the fleet's computers. None of them is connected, so they keep listing this app until you remove it on one. Projects and threads stay on the computers, and separate pairings keep working.",
          ),
        ),
        action: resolve(msg("Sign out")),
      };
    case "forget-fleet":
      return {
        title: resolve(msg`Forget the fleet on ${{ computer: label }}?`),
        description: resolve(
          msg`${{ computer: label }} clears its fleet, so it can join one again. Its projects and threads stay on it, and separate links and pairings keep working.`,
        ),
        action: resolve(msg("Forget fleet")),
      };
    case "remove-from-device":
      return {
        title: resolve(msg`Remove ${{ computer: label }} from this device?`),
        description: resolve(
          msg(
            "This deletes the threads and drafts saved here for it. It stays in the fleet, and your other apps still reach it. You can show it on this device again.",
          ),
        ),
        action: resolve(msg("Remove from this device")),
      };
  }
}

/**
 * The one thing that gets a computer out of a membership that no longer works, or null when it
 * comes back by itself. It can join again afterwards.
 */
export const fleetSelfExit = (status: FleetSelfStatus): "leave" | "forget-fleet" | null => {
  switch (status) {
    case "active":
    case "suspended":
      return null;
    case "unapproved":
      return "leave";
    case "removed":
    case "departed":
    case "identity-lost":
      return "forget-fleet";
  }
};

/**
 * The computer that answers for each fleet, from connected ones in the order to prefer them. One
 * whose own membership works comes before one that only still holds the records.
 */
export function fleetAnswering<T extends { readonly snapshot: FleetSnapshot | null }>(
  computers: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const answering = new Map<FleetId, T>();
  for (const computer of computers) {
    const fleet = computer.snapshot?.fleet;
    if (!fleet) continue;
    const current = answering.get(fleet.fleetId)?.snapshot?.fleet;
    if (!current || (current.selfStatus !== "active" && fleet.selfStatus === "active"))
      answering.set(fleet.fleetId, computer);
  }
  return [...answering.values()];
}

/**
 * The link another computer or app opens, or null when `host` has no address it could reach. Pass
 * `linkableMachine(environment)`: a computer invitation never travels over plain HTTP.
 */
export function fleetInvitationUrl(
  { kind, fleetId, credential, relay }: FleetInvitation,
  host: Pick<LinkableMachine, "environmentId" | "urls" | "irohRelayUrls">,
): string | null {
  if (relay?.pairingUrl !== undefined) return relay.pairingUrl;
  const [url, ...routes] = host.urls;
  if (url === undefined) return null;
  return buildPairingUrl(url, credential, {
    environmentId: host.environmentId,
    routes,
    irohRelayUrls: host.irohRelayUrls,
    fleet: { kind, fleetId },
  });
}

/** What to run on a computer without a screen. Words are shorter to type than the link. */
export const fleetJoinCommand = ({ relay }: FleetInvitation, url: string): string =>
  `supaterm fleet join "${relay === undefined ? url : displayPairingWords(relay.words)}"`;

/** Whether this app reaches a computer only through a fleet. */
export const isFleetEntry = (entry: ConnectionCatalogEntry): boolean =>
  connectionRoutes(entry).every(isFleetRoute);

/** A fleet computer that is listed but switched off, which opening it by name switches on. */
export const turnsOnWhenOpened = (entry: ConnectionCatalogEntry | undefined): boolean =>
  entry !== undefined &&
  !entry.enabled &&
  entry.unsupportedReason === undefined &&
  isFleetEntry(entry);

/** Shown wherever a computer is added. */
export const FLEET_COMPUTER_CONSENT = msg(
  "Computers in a fleet have full access to each other. Agents on any of them can work on the others, and every app paired with the fleet can use this computer.",
);
/** Shown wherever an app is paired with a whole fleet. */
export const FLEET_APP_CONSENT = msg(
  "This app gets full access to every computer in the fleet, including ones added later.",
);

/** A connected computer that answers for its own fleet. */
export interface FleetHost {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Null until it answered. */
  readonly snapshot: FleetSnapshot | null;
}

/**
 * The computers to choose from when looking at a fleet, in the caller's order. Any active member
 * answers for its whole fleet, so one of them is enough. A computer that lost its place answers
 * only for itself. All of them are choices while none is in a fleet.
 */
export function fleetHostChoices<Host extends FleetHost>(
  hosts: ReadonlyArray<Host>,
): ReadonlyArray<Host> {
  const answered = new Set<FleetId>();
  const active: Array<Host> = [];
  const inactive: Array<Host> = [];
  for (const host of hosts) {
    const fleet = host.snapshot?.fleet;
    if (fleet == null) continue;
    if (fleet.selfStatus !== "active") inactive.push(host);
    else if (!answered.has(fleet.fleetId)) {
      answered.add(fleet.fleetId);
      active.push(host);
    }
  }
  return active.length + inactive.length === 0 ? hosts : [...active, ...inactive];
}

/**
 * The link that carries `invitation` from `inviter` to another device, or null when this app knows
 * no address of `inviter` that another device could use.
 */
export function fleetInvitationLink(
  invitation: FleetInvitation,
  inviter: Pick<LinkableMachine, "environmentId" | "urls" | "irohRelayUrls">,
): string | null {
  if (invitation.relay?.pairingUrl !== undefined) return invitation.relay.pairingUrl;
  const [url, ...routes] = inviter.urls;
  if (url === undefined) return null;
  return buildPairingUrl(url, invitation.credential, {
    environmentId: inviter.environmentId,
    routes,
    irohRelayUrls: inviter.irohRelayUrls,
    fleet: { kind: invitation.kind, fleetId: invitation.fleetId },
  });
}

/** What a person can do with one member from this app. */
export type FleetMemberAction =
  /** Lets it back into the one computer that revoked it. */
  | "allow"
  | "turn-on"
  | "turn-off"
  /** Lists it on this app again. */
  | "restore"
  /** Deletes what this app saved for it and stops listing it here. */
  | "forget"
  /** The computer takes itself out, which is final and lets other apps clean up. */
  | "leave"
  | "remove"
  | "sign-out";

const LOCAL_ACTIONS: Record<AppFleetComputerAccess, ReadonlyArray<FleetMemberAction>> = {
  on: ["turn-off", "forget"],
  off: ["turn-on", "forget"],
  hidden: ["forget"],
  forgotten: ["restore"],
  separate: [],
  "no-address": ["forget"],
};

export const appFleetComputerActions = (
  access: AppFleetComputerAccess,
): ReadonlyArray<FleetMemberAction> => LOCAL_ACTIONS[access];

export function fleetMemberActions(
  member: Pick<FleetMember, "kind" | "status" | "deniedHere">,
  input: {
    /** What this app does with the computer, when this app is in the fleet too. */
    readonly access?: AppFleetComputerAccess | undefined;
    /** The computer is connected to this app, which may change its membership. */
    readonly canLeave: boolean;
    /** The computer that answers may take others out. */
    readonly canRemove: boolean;
  },
): ReadonlyArray<FleetMemberAction> {
  const local = input.access === undefined ? [] : appFleetComputerActions(input.access);
  if (member.status === "removed" || member.status === "departed") {
    return local.filter((action) => action === "forget");
  }
  return [
    ...(member.deniedHere === true ? (["allow"] as const) : []),
    ...local,
    ...(member.kind === "computer" && input.canLeave
      ? (["leave"] as const)
      : !input.canRemove
        ? []
        : member.kind === "computer"
          ? (["remove"] as const)
          : (["sign-out"] as const)),
  ];
}

export interface FleetConfirmation {
  readonly title: string;
  readonly message: string;
  readonly confirm: string;
}

const COMPUTER_REMOVAL_KEEPS = msg(
  "Its projects and threads stay on it, and separate links and pairings keep working. A sleeping computer applies this when it wakes.",
);

/** What to ask before an action that takes something away, or null for one that needs no asking. */
export function fleetActionConfirmation(
  action: FleetMemberAction,
  member: {
    readonly label: string;
    readonly isThisApp?: boolean;
    /** No computer is connected to tell, so only this device changes. */
    readonly isOffline?: boolean;
  },
  resolve: M = mSource,
): FleetConfirmation | null {
  const { label } = member;
  switch (action) {
    case "allow":
    case "turn-on":
    case "turn-off":
    case "restore":
      return null;
    case "forget":
      return {
        title: resolve(msg`Remove ${{ computer: label }} from this device?`),
        message: resolve(
          msg(
            "This deletes what this app saved for it, drafts included. It stays in the fleet, and you can show it here again.",
          ),
        ),
        confirm: resolve(msg("Remove from this device")),
      };
    case "leave":
      return {
        title: resolve(msg`Take ${{ computer: label }} out of the fleet?`),
        message: resolve(COMPUTER_REMOVAL_KEEPS),
        confirm: resolve(msg("Leave fleet")),
      };
    case "remove":
      return {
        title: resolve(msg`Remove ${{ computer: label }} from the fleet?`),
        message: resolve(COMPUTER_REMOVAL_KEEPS),
        confirm: resolve(msg("Remove from fleet")),
      };
    case "sign-out":
      return {
        title:
          member.isThisApp === true
            ? resolve(msg("Sign out this app?"))
            : resolve(msg`Sign out ${{ app: label }}?`),
        message:
          member.isThisApp === true
            ? resolve(
                member.isOffline === true
                  ? msg(
                      "This app loses access to every computer in the fleet and deletes what it saved for them. No computer is connected, so the fleet lists this app until someone signs it out there.",
                    )
                  : msg(
                      "This app loses access to every computer in the fleet and deletes what it saved for them. Projects and threads stay on the computers, and separate pairings keep working. A sleeping computer applies this when it wakes.",
                    ),
              )
            : resolve(
                msg(
                  "It loses access to every computer in the fleet. Projects and threads stay on the computers, and separate pairings keep working. A sleeping computer applies this when it wakes.",
                ),
              ),
        confirm: resolve(msg("Sign out")),
      };
  }
}

/** The one step that gets a computer out of a membership it cannot use, or null while none helps. */
export const fleetSelfNextStep = (status: FleetSelfStatus): "leave" | "forget" | null =>
  (
    {
      active: null,
      suspended: null,
      unapproved: "leave",
      removed: "forget",
      departed: "forget",
      "identity-lost": "forget",
    } as const
  )[status];

/** Asked before a computer drops a membership it can no longer use. */
export const fleetForgetConfirmation = (
  label: string,
  resolve: M = mSource,
): FleetConfirmation => ({
  title: resolve(msg`Forget the fleet on ${{ computer: label }}?`),
  message: resolve(
    msg("Its projects and threads stay on it. Afterwards it can join a fleet again."),
  ),
  confirm: resolve(msg("Forget fleet")),
});

/** What revoking a fleet session in one computer's access settings does, and what it leaves. */
export const fleetSessionRevokeConsequence = (computer: string, resolve: M = mSource): string =>
  resolve(
    msg`This ends its fleet access to ${{ computer }} only. To end it on every computer, sign it out in Fleet.`,
  );
