import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  FLEET_PROOF_PURPOSES,
  FleetError,
  FleetErrorReason,
  type FleetChange,
  type FleetComputer,
  type FleetId,
  type FleetView,
} from "@supaterm/contracts/fleet";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import {
  decodeFleetSecret,
  encodeFleetSecret,
  fleetChangeWire,
  fleetMemberKey,
  newFleetSecret,
  readFleetInvitationUrl,
  resolveFleet,
  signFleetChange,
  signFleetProof,
  verifyFleetChange,
  type VerifiedFleetChange,
} from "@supaterm/shared/fleet";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ClientCapabilities from "./platform/capabilities.ts";
import * as ConnectionOnboarding from "./connection/onboarding.ts";
import * as EnvironmentRegistry from "./connection/registry.ts";
import { FleetDeviceStore } from "./platform/fleetDevice.ts";
import type { FleetDeviceIdentity } from "./platform/storageDocument.ts";
import { leaseRelayOrigin, RelayGateway } from "./relay/gateway.ts";
import { MarkedText, translatableMessage } from "./errors/translatable.ts";
import { makeEnvironmentHttpApiGroupClient } from "./rpc/http.ts";
import { runEnvironmentRpcCommand } from "./state/runtime.ts";

/** The Fleet computers `view` names that this client has no saved connection to. */
export const fleetComputersToConnect = (
  view: FleetView,
  saved: ReadonlySet<EnvironmentId>,
): ReadonlyArray<FleetComputer> =>
  view.state?.members.flatMap(({ member }) =>
    member.kind === "computer" && member.key !== view.self && !saved.has(member.environmentId)
      ? [member]
      : [],
  ) ?? [];

/** What went wrong on this device, in words it can show in the user's language. */
export class FleetClientError extends Schema.TaggedError<FleetClientError>()("FleetClientError", {
  reason: FleetErrorReason,
  message: Schema.String,
  i18nMessage: MarkedText,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const isFleetError = Schema.is(FleetError);

const unreachable = (cause: unknown) =>
  new FleetClientError({
    reason: "unreachable",
    ...translatableMessage(msg("That Fleet computer did not answer. Wake it, then try again.")),
    cause,
  });

interface FleetAddress {
  readonly relayAddress: string;
  readonly irohRelayUrls?: IrohRelayUrls | undefined;
}

const fleetAt = <A, E>(
  computer: FleetAddress,
  use: (
    client: Effect.Success<ReturnType<typeof makeEnvironmentHttpApiGroupClient<"fleet">>>,
  ) => Effect.Effect<A, E, never>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { origin } = yield* leaseRelayOrigin(
        computer.relayAddress,
        computer.irohRelayUrls === undefined ? undefined : { relayUrls: computer.irohRelayUrls },
      );
      const client = yield* makeEnvironmentHttpApiGroupClient(origin, "fleet");
      return yield* use(client);
    }),
  ).pipe(Effect.mapError((error) => (isFleetError(error) ? error : unreachable(error))));

const verified = (changes: ReadonlyArray<FleetChange>) =>
  changes.flatMap((change) => {
    const checked = verifyFleetChange(change);
    return checked === null ? [] : [checked];
  });

const merged = (identity: FleetDeviceIdentity, incoming: ReadonlyArray<FleetChange>) => {
  const resolution = resolveFleet(identity.fleetId, [
    ...verified(identity.changes),
    ...verified(incoming),
  ]);
  return resolution === null
    ? identity
    : { ...identity, changes: resolution.changes.map(fleetChangeWire) };
};

const deviceLabel = Effect.gen(function* () {
  const { metadata, deviceName } = yield* ClientCapabilities.ClientPresentation;
  const label = (deviceName?.trim() || metadata.label || metadata.os || metadata.browser) ?? "";
  return label.slice(0, 80).trim() || metadata.deviceType || "phone";
});

/** Whether this client reaches relay addresses, the only address a Fleet computer is known by. */
export const canOpenFleetComputers = Effect.serviceOption(RelayGateway).pipe(
  Effect.map((gateway) => gateway._tag === "Some" && gateway.value.available),
);

const savedEnvironments = Effect.gen(function* () {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  return new Set((yield* SubscriptionRef.get(registry.entries)).keys());
});

/**
 * Signs this device in to every Fleet computer it has not saved yet, with its own key. A
 * computer that answers with newer changes passes them on to the next.
 */
export const connectFleetAsDevice = Effect.fn("clientRuntime.fleet.connectAsDevice")(function* () {
  const store = yield* FleetDeviceStore;
  const onboarding = yield* ConnectionOnboarding.ConnectionOnboarding;
  let identity = Option.getOrUndefined(yield* store.get);
  if (identity === undefined || !(yield* canOpenFleetComputers)) return [];
  const secret = decodeFleetSecret(identity.secret);
  const key = fleetMemberKey(secret);
  const saved = yield* savedEnvironments;
  // What this device last heard can be old: a computer may have joined since, or this device left.
  const known = resolveFleet(identity.fleetId, verified(identity.changes));
  for (const { member } of known?.state.members ?? []) {
    if (member.kind !== "computer") continue;
    const current = identity;
    const heard = yield* fleetAt(member, (client) =>
      client.challenge().pipe(
        Effect.flatMap(({ challenge }) =>
          client.sync({
            payload: {
              fleetId: current.fleetId,
              changes: current.changes,
              proof: {
                key,
                challenge,
                signature: signFleetProof(secret, FLEET_PROOF_PURPOSES.sync, challenge).signature,
              },
            },
          }),
        ),
      ),
    ).pipe(Effect.option);
    if (Option.isNone(heard)) continue;
    identity = merged(identity, heard.value.changes);
    yield* store.set(identity);
    break;
  }
  const resolution = resolveFleet(identity.fleetId, verified(identity.changes));
  if (resolution === null || resolution.removedKeys.has(key)) {
    yield* store.clear;
    return [];
  }
  const view: FleetView = { self: key, state: resolution.state };
  const connected: Array<EnvironmentId> = [];
  for (const computer of fleetComputersToConnect(view, saved)) {
    const current = identity;
    const issued = yield* fleetAt(computer, (client) =>
      client.challenge().pipe(
        Effect.flatMap(({ challenge }) =>
          client.session({
            payload: {
              fleetId: current.fleetId,
              changes: current.changes,
              proof: {
                key,
                challenge,
                signature: signFleetProof(secret, FLEET_PROOF_PURPOSES.session, challenge)
                  .signature,
              },
              label: current.label,
            },
          }),
        ),
      ),
    ).pipe(Effect.option);
    if (Option.isNone(issued)) continue;
    identity = merged(identity, issued.value.changes);
    yield* store.set(identity);
    connected.push(
      yield* onboarding.registerIssued({
        environmentId: computer.environmentId,
        httpBaseUrl: computer.relayAddress,
        irohRelayUrls: computer.irohRelayUrls,
        token: issued.value.token,
      }),
    );
  }
  return connected;
});

/** Joins the Fleet an invitation link is from as this device, then opens every computer in it. */
export const joinFleetAsDevice = Effect.fn("clientRuntime.fleet.joinAsDevice")(function* (
  invitationUrl: string,
) {
  const link = readFleetInvitationUrl(invitationUrl);
  if (link === null) {
    return yield* new FleetClientError({
      reason: "invitation_invalid",
      ...translatableMessage(msg("That is not a Fleet invitation.")),
    });
  }
  const store = yield* FleetDeviceStore;
  if (Option.isSome(yield* store.get)) {
    return yield* new FleetClientError({
      reason: "already_in_fleet",
      ...translatableMessage(msg("This device is already in a Fleet. Leave it first.")),
    });
  }
  const secret = yield* newFleetSecret;
  const label = yield* deviceLabel;
  const member = { kind: "device" as const, key: fleetMemberKey(secret), label };
  const changes = yield* fleetAt(
    { relayAddress: link.address, irohRelayUrls: link.irohRelayUrls },
    (client) =>
      client.join({
        payload: {
          invitation: link.token,
          member,
          signature: signFleetProof(secret, FLEET_PROOF_PURPOSES.join, link.token).signature,
        },
      }),
  );
  const checked = verified(changes.changes);
  const genesis = checked.find((change) => change.body.fleetId === null);
  const resolution =
    genesis === undefined ? null : resolveFleet(genesis.id as unknown as FleetId, checked);
  if (genesis === undefined || resolution?.member(member.key) === undefined) {
    return yield* new FleetClientError({
      reason: "incompatible",
      ...translatableMessage(
        msg("That computer answered without adding this device to its Fleet."),
      ),
    });
  }
  yield* store.set({
    secret: encodeFleetSecret(secret),
    label,
    fleetId: genesis.id as unknown as FleetId,
    changes: resolution.changes.map(fleetChangeWire),
  });
  return yield* connectFleetAsDevice();
});

/** Hands this device's own removal to a Fleet computer, then forgets its key. */
export const leaveFleetAsDevice = Effect.fn("clientRuntime.fleet.leaveAsDevice")(function* () {
  const store = yield* FleetDeviceStore;
  const identity = Option.getOrUndefined(yield* store.get);
  if (identity === undefined) return;
  const secret = decodeFleetSecret(identity.secret);
  const key = fleetMemberKey(secret);
  const known: ReadonlyArray<VerifiedFleetChange> = verified(identity.changes);
  const resolution = resolveFleet(identity.fleetId, known);
  if (resolution !== null) {
    const removal = signFleetChange(secret, {
      fleetId: identity.fleetId,
      parents: resolution.heads,
      at: DateTime.formatIso(yield* DateTime.now),
      op: { type: "remove", key },
    });
    const changes = [...identity.changes, fleetChangeWire(removal)];
    for (const { member } of resolution.state.members) {
      if (member.kind !== "computer") continue;
      const handed = yield* fleetAt(member, (client) =>
        client.challenge().pipe(
          Effect.flatMap(({ challenge }) =>
            client.sync({
              payload: {
                fleetId: identity.fleetId,
                changes,
                proof: {
                  key,
                  challenge,
                  signature: signFleetProof(secret, FLEET_PROOF_PURPOSES.sync, challenge).signature,
                },
              },
            }),
          ),
        ),
      ).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (handed) break;
    }
  }
  yield* store.clear;
});

/**
 * Opens the Fleet computers `view` names through `environmentId`, a Fleet computer this client
 * holds full access on, so the client needs no key of its own.
 */
export const connectFleetThrough = Effect.fn("clientRuntime.fleet.connectThrough")(function* (
  environmentId: EnvironmentId,
  view: FleetView,
) {
  const onboarding = yield* ConnectionOnboarding.ConnectionOnboarding;
  const connected: Array<EnvironmentId> = [];
  if (!(yield* canOpenFleetComputers)) return connected;
  // A session opened through another computer is tied to that computer's key, so removing this
  // device would leave it open. A device with a key of its own signs in with that key instead.
  if (Option.isSome(yield* (yield* FleetDeviceStore).get)) return yield* connectFleetAsDevice();
  for (const computer of fleetComputersToConnect(view, yield* savedEnvironments)) {
    const issued = yield* runEnvironmentRpcCommand(environmentId, WS_METHODS.fleetSignIn, {
      key: computer.key,
    }).pipe(Effect.option);
    if (Option.isNone(issued)) continue;
    connected.push(
      yield* onboarding.registerIssued({
        environmentId: issued.value.environmentId,
        httpBaseUrl: issued.value.relayAddress,
        irohRelayUrls: issued.value.irohRelayUrls,
        token: issued.value.token,
      }),
    );
  }
  return connected;
});

export interface FleetHostView {
  readonly environmentId: EnvironmentId;
  readonly view: FleetView;
}

/** One Fleet computer to open each missing computer through, so two never open the same one. */
export const fleetConnectPlan = (
  hosts: ReadonlyArray<FleetHostView>,
  saved: ReadonlySet<EnvironmentId>,
): ReadonlyArray<FleetHostView> => {
  const claimed = new Set<EnvironmentId>();
  return hosts.flatMap((host) => {
    const missing = fleetComputersToConnect(host.view, saved).filter(
      (computer) => !claimed.has(computer.environmentId),
    );
    for (const computer of missing) claimed.add(computer.environmentId);
    return missing.length === 0 ? [] : [host];
  });
};

/**
 * Puts `base` in a Fleet, creating it there if it has none, then has each of `others` join it
 * with an invitation `base` mints for it. Returns the computers that joined.
 */
export const migrateToFleet = Effect.fn("clientRuntime.fleet.migrate")(function* (
  base: EnvironmentId,
  others: ReadonlyArray<EnvironmentId>,
) {
  const joined: Array<EnvironmentId> = [];
  if (others.length === 0) {
    const created = yield* runEnvironmentRpcCommand(base, WS_METHODS.fleetInvite, {});
    yield* runEnvironmentRpcCommand(base, WS_METHODS.fleetCancelInvitation, { id: created.id });
    return joined;
  }
  for (const other of others) {
    const invitation = yield* runEnvironmentRpcCommand(base, WS_METHODS.fleetInvite, {});
    const result = yield* runEnvironmentRpcCommand(other, WS_METHODS.fleetJoin, {
      invitationUrl: invitation.invitationUrl,
    }).pipe(Effect.option);
    if (Option.isSome(result)) joined.push(other);
    else
      yield* runEnvironmentRpcCommand(base, WS_METHODS.fleetCancelInvitation, {
        id: invitation.id,
      }).pipe(Effect.ignore);
  }
  return joined;
});

export interface FleetCandidate {
  readonly environmentId: EnvironmentId;
  /** The computer this app runs on, as the desktop app's own server is. */
  readonly local: boolean;
  /** Whether this client holds full access there, which every Fleet change needs. */
  readonly fullAccess: boolean;
  readonly supportsFleet: boolean;
  readonly view: FleetView | undefined;
}

/** Which computer's Fleet a client shows and changes: one already in a Fleet, this one first. */
export const fleetBaseEnvironment = (candidates: ReadonlyArray<FleetCandidate>) => {
  const usable = candidates.filter((candidate) => candidate.fullAccess && candidate.supportsFleet);
  const byLocal = [...usable].sort((left, right) => Number(right.local) - Number(left.local));
  return (
    (byLocal.find((candidate) => candidate.view?.self != null) ?? byLocal[0])?.environmentId ?? null
  );
};

/** The computers a client can enroll when Fleet is turned on: full access, and in no Fleet yet. */
export const fleetEnrollable = (candidates: ReadonlyArray<FleetCandidate>, base: EnvironmentId) =>
  candidates.flatMap((candidate) =>
    candidate.environmentId !== base &&
    candidate.fullAccess &&
    candidate.supportsFleet &&
    candidate.view !== undefined &&
    candidate.view.self === null
      ? [candidate.environmentId]
      : [],
  );

export type FleetMemberStatus =
  | "this-computer"
  | "this-device"
  | "online"
  | "offline"
  | "opening"
  | "needs-relay";

export interface FleetMemberRow {
  readonly key: FleetComputer["key"];
  readonly label: string;
  readonly kind: "computer" | "device";
  readonly status: FleetMemberStatus | null;
  readonly environmentId: EnvironmentId | null;
  /** The computer whose Fleet this is, which this client manages it through. */
  readonly base: boolean;
}

/**
 * The Fleet as rows: the base computer first, then the other computers, then devices. A computer
 * is online when this client is connected to it, and opening while it has no saved connection yet.
 */
export const fleetMemberRows = (
  view: FleetView,
  options: {
    readonly connection: (environmentId: EnvironmentId) => "connected" | "saved" | null;
    readonly deviceKey: FleetComputer["key"] | null;
    /** Whether this client reaches relay addresses, which a plain browser does not. */
    readonly canOpenComputers: boolean;
    /** Whether this client runs on the base computer, as the desktop app does on its own. */
    readonly onBase: boolean;
  },
): ReadonlyArray<FleetMemberRow> => {
  const { connection, deviceKey, canOpenComputers, onBase } = options;
  const rows = (view.state?.members ?? []).map(({ member }): FleetMemberRow => {
    if (member.kind === "device") {
      return {
        key: member.key,
        label: member.label,
        kind: "device",
        status: member.key === deviceKey ? "this-device" : null,
        environmentId: null,
        base: false,
      };
    }
    const reached = connection(member.environmentId);
    const base = member.key === view.self;
    return {
      key: member.key,
      label: member.label,
      kind: "computer",
      status:
        base && onBase
          ? "this-computer"
          : reached === "connected"
            ? "online"
            : reached === "saved"
              ? "offline"
              : canOpenComputers
                ? "opening"
                : "needs-relay",
      environmentId: member.environmentId,
      base,
    };
  });
  const rank = (row: FleetMemberRow) =>
    row.base || row.status === "this-device" ? 0 : row.kind === "computer" ? 1 : 2;
  return rows.sort(
    (left, right) => rank(left) - rank(right) || left.label.localeCompare(right.label),
  );
};

/** Removals some computer has not confirmed yet, with the names of those computers. */
export const fleetPendingRemovals = (view: FleetView) => {
  const labels = new Map(
    (view.state?.members ?? []).map(({ member }) => [member.key, member.label] as const),
  );
  return (view.state?.removals ?? []).flatMap((removal) =>
    removal.waitingFor.length === 0
      ? []
      : [
          {
            key: removal.key,
            label: removal.label,
            waitingFor: removal.waitingFor.map((key) => labels.get(key) ?? key.slice(0, 8)),
          },
        ],
  );
};

/**
 * Turns Fleet on for the computers this client holds full access on: the one already in a Fleet
 * (this computer first) becomes the base, or this computer starts one, and the rest join it.
 */
export const migrateConnectedToFleet = Effect.fn("clientRuntime.fleet.migrateConnected")(function* (
  candidates: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly local: boolean }>,
) {
  const viewed = yield* Effect.forEach(
    candidates,
    (candidate) =>
      runEnvironmentRpcCommand(candidate.environmentId, WS_METHODS.fleetGet, {}).pipe(
        Effect.option,
        Effect.map((view) => ({ ...candidate, view: Option.getOrUndefined(view) })),
      ),
    { concurrency: 4 },
  );
  const reachable = viewed.filter((candidate) => candidate.view !== undefined);
  const ordered = [...reachable].sort((left, right) => Number(right.local) - Number(left.local));
  const base = ordered.find((candidate) => candidate.view?.self != null) ?? ordered[0];
  if (base === undefined) return [];
  return yield* migrateToFleet(
    base.environmentId,
    reachable.flatMap((candidate) =>
      candidate.environmentId !== base.environmentId && candidate.view?.self === null
        ? [candidate.environmentId]
        : [],
    ),
  );
});
