import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { PeerLink, PeerLinkError } from "@supaterm/contracts/peerLink";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

type Generation = Pick<PeerLink, "environmentId" | "linkedAt">;

/**
 * The computers this environment may work on because they share its fleet. `PeerLinks` reads them
 * beside the links people made. By default there is no fleet.
 */
export const FleetPeers = Context.Reference<{
  /** The active ones as links. Nothing is asked of them. */
  readonly links: Effect.Effect<ReadonlyArray<PeerLink>, PeerLinkError>;
  /**
   * The session held on one of them, started on first use. With `linkedAt`, only the session
   * started then. Fails for a computer that lost its place in the fleet, and is none for one the
   * fleet never had.
   */
  readonly grant: (
    environmentId: EnvironmentId,
    linkedAt: string | undefined,
  ) => Effect.Effect<
    Option.Option<{ readonly link: PeerLink; readonly token: string }>,
    PeerLinkError
  >;
  /** Drops a session its computer refused, so the next use starts another. */
  readonly discard: (session: Generation) => Effect.Effect<void, PeerLinkError>;
  readonly recordOutcome: (
    session: Generation,
    outcome: { readonly error: string | null },
  ) => Effect.Effect<void>;
  readonly recordExpiry: (session: Generation, expiresAt: DateTime.Utc) => Effect.Effect<void>;
  /** Emits once `links` changed and the sessions of computers no longer in it are dropped. */
  readonly changes: Stream.Stream<void>;
}>("supaterm/peer/FleetPeers", {
  defaultValue: () => ({
    links: Effect.succeed([]),
    grant: () => Effect.succeedNone,
    discard: () => Effect.void,
    recordOutcome: () => Effect.void,
    recordExpiry: () => Effect.void,
    changes: Stream.empty,
  }),
});
