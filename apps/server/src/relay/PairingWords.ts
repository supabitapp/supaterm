import type {
  AuthCreatePairingCredentialInput,
  RelayPairingWords,
  RelayPreparationError,
} from "@supaterm/contracts";
import { buildPairingUrl } from "@supaterm/shared/remote";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as PairingGrantStore from "../auth/PairingGrantStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as IrohHost from "../iroh/IrohHost.ts";
import type * as ManagedLimits from "../policy/managedLimits.ts";
import * as RelayAccess from "./RelayAccess.ts";

export class PairingWordsOfferError extends Schema.TaggedError<PairingWordsOfferError>()(
  "PairingWordsOfferError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The pairing words could not be published.";
  }
}

export class PairingWords extends Context.Service<
  PairingWords,
  {
    /**
     * Issues a pairing link and shows it to nobody: the host hands it to the
     * device that proves the returned words. The link is revoked as soon as
     * the words end any other way, so a guess never leaves a usable token, and
     * the words stop as soon as the link is revoked.
     */
    readonly create: (
      input: AuthCreatePairingCredentialInput,
    ) => Effect.Effect<
      RelayPairingWords,
      | RelayPreparationError
      | PairingWordsOfferError
      | EnvironmentAuth.ServerAuthInternalError
      | ManagedLimits.ManagedPolicyRefusedError
    >;
  }
>()("supaterm/relay/PairingWords") {}

const make = Effect.gen(function* () {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const links = yield* PairingGrantStore.PairingGrantStore;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const host = yield* IrohHost.IrohHost;
  const relay = yield* RelayAccess.RelayAccess;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());

  const create: PairingWords["Service"]["create"] = Effect.fn("PairingWords.create")(
    function* (input) {
      yield* relay.prepareIroh;
      const environmentId = yield* environment.getEnvironmentId;
      const issued = yield* auth.issuePairingCredential(input);
      const revoke = auth.revokePairingLink(issued.id).pipe(Effect.ignore);
      const now = yield* DateTime.now;
      const prepared = yield* relay.irohConnection.pipe(Effect.tapError(() => revoke));
      const offer = yield* host
        .offerPairing({
          payload: buildPairingUrl(prepared.relayEndpoint, issued.credential, {
            environmentId,
            relayUrl: prepared.relayUrl,
            irohRelayUrls: prepared.irohRelayUrls,
          }),
          ttlMs: Math.max(1, Duration.toMillis(DateTime.distance(now, issued.expiresAt))),
        })
        .pipe(
          Effect.tapError(() => revoke),
          Effect.mapError((cause) => new PairingWordsOfferError({ cause })),
        );
      const ended = Effect.promise(() => offer.outcome).pipe(
        Effect.flatMap((outcome) => (outcome === "paired" ? Effect.void : revoke)),
      );
      const linkGone = links.streamChanges.pipe(
        Stream.filter((change) => change.type === "pairingLinkRemoved" && change.id === issued.id),
        Stream.runHead,
        Effect.andThen(Effect.sync(offer.cancel)),
      );
      runFork(Effect.raceFirst(ended, linkGone));
      return {
        id: issued.id,
        words: offer.words,
        expiresAt: issued.expiresAt,
        ...(issued.subject === undefined ? {} : { subject: issued.subject }),
      };
    },
  );

  return PairingWords.of({ create });
});

export const layer = Layer.effect(PairingWords, make);
