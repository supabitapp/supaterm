import { FleetError } from "@supaterm/contracts/fleet";
import {
  DEFAULT_IROH_LOOKUP_URL,
  type IrohRelayUrls,
  normalizeIrohLookupUrl,
  publishesIrohHomeRelay,
} from "@supaterm/contracts/relay";
import { formatPairingWords, parsePairingWords } from "@supaterm/shared/iroh/protocol";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as IrohHelper from "../iroh/IrohHelper.ts";
import * as IrohHost from "../iroh/IrohHost.ts";
import * as RelayAccess from "../relay/RelayAccess.ts";
import * as ServerSettings from "../serverSettings.ts";

export interface FleetWordsOffer {
  readonly words: string;
  /** Settles once the words are spent or end; true when a device proved them. */
  readonly proved: Promise<boolean>;
  readonly cancel: () => void;
}

/** What Fleet needs of the Encrypted Relay: this computer's address, and words that stand for a link. */
export class FleetRelay extends Context.Service<
  FleetRelay,
  {
    /** This computer's relay address, and its relays when they are not Supaterm's. */
    readonly self: Effect.Effect<
      { readonly relayAddress: string; readonly irohRelayUrls?: IrohRelayUrls },
      FleetError
    >;
    readonly offerWords: (
      payload: string,
      ttl: Duration.Duration,
    ) => Effect.Effect<FleetWordsOffer, FleetError>;
    /** The link that four words stand for, or the input itself when it is not words. */
    readonly lookUp: (input: string) => Effect.Effect<string, FleetError>;
  }
>()("supaterm/fleet/FleetRelay") {}

const unavailable = (message: string) => (cause: unknown) =>
  new FleetError({ reason: "relay_unavailable", message, cause });

const make = Effect.gen(function* () {
  const relay = yield* RelayAccess.RelayAccess;
  const host = yield* IrohHost.IrohHost;
  const helper = yield* IrohHelper.IrohHelper;
  const settings = yield* ServerSettings.ServerSettingsService;

  const lookupUrl = settings.getSettings.pipe(
    Effect.map(
      ({ irohLookupUrl }) =>
        normalizeIrohLookupUrl(irohLookupUrl || DEFAULT_IROH_LOOKUP_URL) ?? DEFAULT_IROH_LOOKUP_URL,
    ),
    Effect.orElseSucceed(() => DEFAULT_IROH_LOOKUP_URL),
  );

  return FleetRelay.of({
    self: relay.prepare.pipe(
      Effect.map((prepared) => ({
        relayAddress: prepared.relayEndpoint,
        ...(publishesIrohHomeRelay(prepared.irohRelayUrls)
          ? {}
          : { irohRelayUrls: prepared.irohRelayUrls }),
      })),
      Effect.mapError(
        unavailable(
          "Fleet computers reach each other through the Encrypted Relay, which is off or unreachable here.",
        ),
      ),
    ),
    offerWords: Effect.fn("FleetRelay.offerWords")(function* (payload, ttl) {
      const lookup = yield* lookupUrl;
      const offer = yield* host
        .offerPairing({ lookupUrl: lookup, payload, ttlMs: Duration.toMillis(ttl) })
        .pipe(Effect.mapError(unavailable("The invitation words could not be published.")));
      return {
        words: formatPairingWords({ words: offer.words, lookupUrl: lookup }),
        proved: offer.outcome.then((outcome) => outcome === "paired"),
        cancel: offer.cancel,
      };
    }),
    lookUp: Effect.fn("FleetRelay.lookUp")(function* (input) {
      const words = parsePairingWords(input);
      if (words === null) return input;
      const client = yield* helper.client.pipe(
        Effect.mapError(unavailable("The invitation words cannot be looked up here.")),
      );
      const joined = client.join(words);
      return yield* Effect.tryPromise({
        try: () => joined.payload,
        catch: (cause) =>
          new FleetError({
            reason: "invitation_invalid",
            message: "Those words did not match an invitation. Ask for new ones.",
            cause,
          }),
      }).pipe(Effect.onInterrupt(() => Effect.sync(joined.cancel)));
    }),
  });
});

export const layer = Layer.effect(FleetRelay, make);
