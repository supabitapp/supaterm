import type {
  FleetEnrollmentId,
  FleetId,
  FleetItem,
  FleetProfileBody,
  FleetProofPurpose,
  FleetPublicKey,
  FleetSignature,
} from "@supaterm/contracts/fleet";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export class AppIdentityError extends Schema.TaggedError<AppIdentityError>()("AppIdentityError", {
  /** `unavailable`: this app has no protected place to keep a key. `missing`: it never made one. */
  reason: Schema.Literals(["unavailable", "missing", "failed"]),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return `This app's fleet key could not be used (${this.reason}).`;
  }
}

export interface AppProofInput {
  readonly purpose: FleetProofPurpose;
  readonly fleetId: FleetId;
  readonly enrollmentId: FleetEnrollmentId;
  readonly audience: EnvironmentId;
  readonly challenge: string;
}

/** One text document for this app's fleet records. None of it is secret. */
export class FleetDocumentStore extends Context.Reference<{
  readonly read: Effect.Effect<string | null, AppIdentityError>;
  /** Atomic across tabs. Returning what it was given writes nothing. */
  readonly modify: (
    edit: (raw: string | null) => string | null,
  ) => Effect.Effect<string | null, AppIdentityError>;
}>("@supaterm/client-runtime/platform/appIdentity/FleetDocumentStore", {
  defaultValue: () => {
    let held: string | null = null;
    return {
      read: Effect.sync(() => held),
      modify: (edit) => Effect.sync(() => (held = edit(held))),
    };
  },
}) {}

/**
 * The key this installation joins fleets with: one per browser origin and profile, phone or
 * desktop app. Nothing reads or makes it before the first fleet pairing, and it never leaves the
 * device. Without a place to keep one, pairing stays with a single computer.
 */
export class AppIdentity extends Context.Reference<{
  /** The saved key, without making one. */
  readonly existing: Effect.Effect<Option.Option<FleetPublicKey>, AppIdentityError>;
  /** Simultaneous first uses, in other tabs too, all get the same key. */
  readonly getOrCreate: Effect.Effect<FleetPublicKey, AppIdentityError>;
  readonly signProfile: (body: FleetProfileBody) => Effect.Effect<FleetItem, AppIdentityError>;
  readonly prove: (input: AppProofInput) => Effect.Effect<FleetSignature, AppIdentityError>;
  readonly reset: Effect.Effect<void, AppIdentityError>;
}>("@supaterm/client-runtime/platform/appIdentity/AppIdentity", {
  defaultValue: () => {
    const unavailable = Effect.fail(new AppIdentityError({ reason: "unavailable" }));
    return {
      existing: unavailable,
      getOrCreate: unavailable,
      signProfile: () => unavailable,
      prove: () => unavailable,
      reset: unavailable,
    };
  },
}) {}
