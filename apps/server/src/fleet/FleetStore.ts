import type { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import {
  FleetEnrollmentId,
  FleetId,
  FleetItemId,
  FleetSignature,
  type FleetItem,
} from "@supaterm/contracts/fleet";
import type { FleetProfileFact, SignedFleetFact } from "@supaterm/shared/fleet/records";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { PersistenceSqlError } from "../persistence/Errors.ts";

/** Records whose support has not arrived. Anyone who can sync can send some, so they are few. */
const MAX_WAITING_ITEMS = 256;

export interface StoredMembership {
  readonly fleetId: FleetId;
  readonly enrollmentId: FleetEnrollmentId;
  /** Names this database's item numbering, so a cursor from another one is not mistaken for it. */
  readonly store: string;
}

export interface StoredFleetItem extends FleetItem {
  readonly id: FleetItemId;
  readonly sequence: number;
}

interface ItemRow {
  readonly sequence: number;
  readonly item_id: string;
  readonly body: string;
  readonly signature: string;
}

/** Fleet membership in SQLite. Callers verify items before they come here. */
export class FleetStore extends Context.Service<
  FleetStore,
  {
    readonly current: Effect.Effect<StoredMembership | null, PersistenceSqlError>;
    /** Fleets this computer left whose other members may not know yet. */
    readonly undelivered: Effect.Effect<ReadonlyArray<StoredMembership>, PersistenceSqlError>;
    readonly join: (
      membership: Omit<StoredMembership, "store">,
    ) => Effect.Effect<StoredMembership, PersistenceSqlError>;
    /** `announced` when a signed departure still has to reach another member. */
    readonly leave: (
      fleetId: FleetId,
      announced: boolean,
    ) => Effect.Effect<void, PersistenceSqlError>;
    readonly markDelivered: (fleetId: FleetId) => Effect.Effect<void, PersistenceSqlError>;
    /** In the order they were stored, which cursors count by. */
    readonly items: (
      fleetId: FleetId,
    ) => Effect.Effect<ReadonlyArray<StoredFleetItem>, PersistenceSqlError>;
    readonly add: (
      fleetId: FleetId,
      items: {
        readonly records: ReadonlyArray<SignedFleetFact>;
        readonly profiles: ReadonlyArray<FleetProfileFact>;
      },
    ) => Effect.Effect<void, PersistenceSqlError>;
    readonly waiting: (
      fleetId: FleetId,
    ) => Effect.Effect<ReadonlyArray<FleetItem>, PersistenceSqlError>;
    readonly replaceWaiting: (
      fleetId: FleetId,
      items: ReadonlyArray<{ readonly id: FleetItemId; readonly item: FleetItem }>,
    ) => Effect.Effect<void, PersistenceSqlError>;
    readonly redeemedBy: (
      pairingLinkId: string,
    ) => Effect.Effect<FleetEnrollmentId | null, PersistenceSqlError>;
    readonly redeem: (
      pairingLinkId: string,
      enrollmentId: FleetEnrollmentId,
      cookie?: AuthSessionId,
    ) => Effect.Effect<void, PersistenceSqlError>;
    readonly transaction: <A, E, R>(
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | SqlError.SqlError, R>;
  }
>()("supaterm/fleet/FleetStore") {}

const failed = (operation: string) => (cause: unknown) =>
  new PersistenceSqlError({ operation: `FleetStore.${operation}`, cause });

const storedItem = (row: ItemRow): StoredFleetItem => ({
  id: FleetItemId.make(row.item_id),
  sequence: row.sequence,
  body: row.body,
  signature: FleetSignature.make(row.signature),
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const memberships = (condition: "current" | "undelivered") =>
    sql<{ fleet_id: string; enrollment_id: string; store_id: string }>`
      SELECT fleet_id, enrollment_id, store_id FROM fleet_memberships
      WHERE ${
        condition === "current"
          ? sql`left_at IS NULL`
          : sql`left_at IS NOT NULL AND departure_delivered_at IS NULL`
      }
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) =>
        rows.map((row): StoredMembership => ({
          fleetId: FleetId.make(row.fleet_id),
          enrollmentId: FleetEnrollmentId.make(row.enrollment_id),
          store: row.store_id,
        })),
      ),
      Effect.mapError(failed(condition)),
    );

  return FleetStore.of({
    current: memberships("current").pipe(Effect.map(([membership]) => membership ?? null)),
    undelivered: memberships("undelivered"),
    join: Effect.fn("FleetStore.join")(
      function* (membership) {
        const store = yield* random.uuidV4();
        // Rejoining a fleet this computer once left keeps its items, under a new numbering.
        yield* sql`
        INSERT INTO fleet_memberships (fleet_id, enrollment_id, store_id, joined_at)
        VALUES (${membership.fleetId}, ${membership.enrollmentId}, ${store}, ${yield* now})
        ON CONFLICT (fleet_id) DO UPDATE SET
          enrollment_id = excluded.enrollment_id,
          store_id = excluded.store_id,
          joined_at = excluded.joined_at,
          left_at = NULL,
          departure_delivered_at = NULL
      `;
        return { ...membership, store };
      },
      Effect.mapError(failed("join")),
    ),
    leave: Effect.fn("FleetStore.leave")(
      function* (fleetId, announced) {
        const at = yield* now;
        yield* sql`
        UPDATE fleet_memberships
        SET left_at = ${at}, departure_delivered_at = ${announced ? null : at}
        WHERE fleet_id = ${fleetId}
      `;
        yield* sql`DELETE FROM fleet_waiting_items WHERE fleet_id = ${fleetId}`;
      },
      Effect.mapError(failed("leave")),
    ),
    markDelivered: Effect.fn("FleetStore.markDelivered")(
      function* (fleetId) {
        yield* sql`
        UPDATE fleet_memberships SET departure_delivered_at = ${yield* now}
        WHERE fleet_id = ${fleetId}
      `;
      },
      Effect.mapError(failed("markDelivered")),
    ),
    items: Effect.fn("FleetStore.items")((fleetId) =>
      sql<ItemRow>`
        SELECT sequence, item_id, body, signature FROM fleet_items
        WHERE fleet_id = ${fleetId} ORDER BY sequence
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.map((rows) => rows.map(storedItem)),
        Effect.mapError(failed("items")),
      ),
    ),
    add: Effect.fn("FleetStore.add")(
      function* (fleetId, { records, profiles }) {
        yield* Effect.forEach(
          records,
          ({ id, item, body }) => sql`
          INSERT OR IGNORE INTO fleet_items
            (fleet_id, item_id, type, enrollment_id, body, signature)
          VALUES (
            ${fleetId}, ${id}, ${body.type},
            ${body.type === "removal" ? body.enrollmentId : body.subject.enrollmentId},
            ${item.body}, ${item.signature}
          )
        `,
          { discard: true },
        );
        yield* Effect.forEach(
          profiles,
          ({ id, item, body }) =>
            // A new row, so a reader that is past the old one still gets the change.
            sql`
            DELETE FROM fleet_items
            WHERE fleet_id = ${fleetId} AND type = 'profile' AND enrollment_id = ${body.enrollmentId}
          `.pipe(
              Effect.andThen(sql`
              INSERT INTO fleet_items (fleet_id, item_id, type, enrollment_id, body, signature)
              VALUES (
                ${fleetId}, ${id}, 'profile', ${body.enrollmentId}, ${item.body}, ${item.signature}
              )
            `),
            ),
          { discard: true },
        );
      },
      Effect.mapError(failed("add")),
    ),
    waiting: Effect.fn("FleetStore.waiting")((fleetId) =>
      sql<Omit<ItemRow, "sequence" | "item_id">>`
        SELECT body, signature FROM fleet_waiting_items
        WHERE fleet_id = ${fleetId} ORDER BY sequence
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.map((rows) =>
          rows.map(({ body, signature }) => ({ body, signature: FleetSignature.make(signature) })),
        ),
        Effect.mapError(failed("waiting")),
      ),
    ),
    replaceWaiting: Effect.fn("FleetStore.replaceWaiting")(
      function* (fleetId, items) {
        yield* sql`DELETE FROM fleet_waiting_items WHERE fleet_id = ${fleetId}`;
        yield* Effect.forEach(
          items.slice(-MAX_WAITING_ITEMS),
          ({ id, item }) => sql`
          INSERT OR IGNORE INTO fleet_waiting_items (fleet_id, item_id, body, signature)
          VALUES (${fleetId}, ${id}, ${item.body}, ${item.signature})
        `,
          { discard: true },
        );
      },
      Effect.mapError(failed("replaceWaiting")),
    ),
    redeemedBy: Effect.fn("FleetStore.redeemedBy")((pairingLinkId) =>
      sql<{ enrollment_id: string }>`
        SELECT enrollment_id FROM fleet_redemptions WHERE pairing_link_id = ${pairingLinkId}
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.map(([row]) =>
          row === undefined ? null : FleetEnrollmentId.make(row.enrollment_id),
        ),
        Effect.mapError(failed("redeemedBy")),
      ),
    ),
    redeem: Effect.fn("FleetStore.redeem")(
      function* (pairingLinkId, enrollmentId, cookie) {
        yield* sql`
        INSERT INTO fleet_redemptions (pairing_link_id, enrollment_id)
        VALUES (${pairingLinkId}, ${enrollmentId})
      `;
        if (cookie !== undefined) {
          yield* sql`
          UPDATE auth_sessions SET fleet_enrollment_id = ${enrollmentId}
          WHERE session_id = ${cookie} AND revoked_at IS NULL AND fleet_enrollment_id IS NULL
        `;
        }
      },
      Effect.mapError(failed("redeem")),
    ),
    transaction: sql.withTransaction,
  });
});

export const layer = Layer.effect(FleetStore, make);
