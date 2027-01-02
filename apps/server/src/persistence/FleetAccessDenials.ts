import type { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import { FleetEnrollmentId } from "@supaterm/contracts/fleet";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { PersistenceSqlError } from "./Errors.ts";

/**
 * Enrollments someone revoked on this computer alone. They are kept apart from the sessions they
 * ended, because a fleet member signs in again by itself and a revoked session would not stop it.
 */
export class FleetAccessDenials extends Context.Service<
  FleetAccessDenials,
  {
    readonly list: Effect.Effect<ReadonlySet<FleetEnrollmentId>, PersistenceSqlError>;
    readonly deny: (enrollmentId: FleetEnrollmentId) => Effect.Effect<void, PersistenceSqlError>;
    /** Denies every enrollment known here but this computer's own and the one behind `sessionId`. */
    readonly denyAllExcept: (sessionId: AuthSessionId) => Effect.Effect<void, PersistenceSqlError>;
    readonly allow: (enrollmentId: FleetEnrollmentId) => Effect.Effect<void, PersistenceSqlError>;
  }
>()("supaterm/persistence/FleetAccessDenials") {}

const failed = (operation: string) => (cause: unknown) =>
  new PersistenceSqlError({ operation: `FleetAccessDenials.${operation}`, cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  return FleetAccessDenials.of({
    list: sql<{ enrollment_id: string }>`SELECT enrollment_id FROM fleet_access_denials`.pipe(
      Effect.map((rows) => new Set(rows.map((row) => FleetEnrollmentId.make(row.enrollment_id)))),
      Effect.mapError(failed("list")),
    ),
    deny: Effect.fn("FleetAccessDenials.deny")(
      function* (enrollmentId) {
        yield* sql`
        INSERT OR IGNORE INTO fleet_access_denials (enrollment_id, denied_at)
        VALUES (${enrollmentId}, ${yield* now})
      `;
      },
      Effect.mapError(failed("deny")),
    ),
    denyAllExcept: Effect.fn("FleetAccessDenials.denyAllExcept")(
      function* (sessionId) {
        yield* sql`
        INSERT OR IGNORE INTO fleet_access_denials (enrollment_id, denied_at)
        SELECT DISTINCT enrollment_id, ${yield* now} FROM fleet_items
        WHERE type IN ('creation', 'approval')
          AND enrollment_id NOT IN (SELECT enrollment_id FROM fleet_memberships)
          AND enrollment_id NOT IN (
            SELECT fleet_enrollment_id FROM auth_sessions
            WHERE session_id = ${sessionId} AND fleet_enrollment_id IS NOT NULL
          )
      `;
      },
      Effect.mapError(failed("denyAllExcept")),
    ),
    allow: Effect.fn("FleetAccessDenials.allow")((enrollmentId) =>
      sql`DELETE FROM fleet_access_denials WHERE enrollment_id = ${enrollmentId}`.pipe(
        Effect.asVoid,
        Effect.mapError(failed("allow")),
      ),
    ),
  });
});

export const layer = Layer.effect(FleetAccessDenials, make);
