import type { AuthCreatePairingCredentialInput } from "@supaterm/contracts/auth";
import type { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import {
  DEFAULT_IROH_LOOKUP_URL,
  normalizeIrohLookupUrl,
  type RelayPairingWords,
  type RelayPreparationError,
} from "@supaterm/contracts/relay";
import { formatPairingWords } from "@supaterm/shared/iroh/protocol";
import { buildPairingUrl } from "@supaterm/shared/remote";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as PairingGrantStore from "../auth/PairingGrantStore.ts";
import * as DirectEndpoints from "../environment/DirectEndpoints.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { type FleetInvitationTarget, fleetInvitationSubject } from "../fleet/invitationSubject.ts";
import * as IrohHost from "../iroh/IrohHost.ts";
import type * as ManagedLimits from "../policy/managedLimits.ts";
import * as ServerSettings from "../serverSettings.ts";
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
    readonly create: (
      input: AuthCreatePairingCredentialInput,
      callerSessionId: AuthSessionId,
      supportsCustomLookup: boolean,
      fleet?: FleetInvitationTarget,
    ) => Effect.Effect<
      RelayPairingWords,
      | RelayPreparationError
      | PairingWordsOfferError
      | EnvironmentAuth.ServerAuthInvalidCredentialError
      | EnvironmentAuth.ServerAuthInternalError
      | ManagedLimits.ManagedPolicyRefusedError
    >;
  }
>()("supaterm/relay/PairingWords") {}

const make = Effect.gen(function* () {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const links = yield* PairingGrantStore.PairingGrantStore;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const endpoints = yield* DirectEndpoints.DirectEndpoints;
  const host = yield* IrohHost.IrohHost;
  const relay = yield* RelayAccess.RelayAccess;
  const settings = yield* ServerSettings.ServerSettingsService;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());

  const create: PairingWords["Service"]["create"] = Effect.fn("PairingWords.create")(
    function* (input, callerSessionId, supportsCustomLookup, fleet) {
      const prepared = yield* relay.prepare;
      const { irohLookupUrl } = yield* settings.getSettings.pipe(
        Effect.mapError((cause) => new PairingWordsOfferError({ cause })),
      );
      const lookupUrl = normalizeIrohLookupUrl(irohLookupUrl || DEFAULT_IROH_LOOKUP_URL);
      if (lookupUrl === null || (!supportsCustomLookup && lookupUrl !== DEFAULT_IROH_LOOKUP_URL))
        return yield* new PairingWordsOfferError({ cause: "Unsupported pairing lookup URL" });
      const environmentId = yield* environment.getEnvironmentId;
      const routes = yield* endpoints.resolveAvailable();
      const issued = yield* fleet === undefined
        ? auth.issuePairingCredential(input, callerSessionId)
        : auth.createPairingLink({
            callerSessionId,
            subject: fleetInvitationSubject(fleet),
            ...(input.label ? { label: input.label } : {}),
          });
      const revoke = auth.revokePairingLink(issued.id).pipe(Effect.ignore);
      const now = yield* DateTime.now;
      const pairingUrl = buildPairingUrl(prepared.relayEndpoint, issued.credential, {
        environmentId,
        routes: routes.map((route) => route.httpBaseUrl),
        irohRelayUrls: prepared.irohRelayUrls,
        ...(fleet === undefined ? {} : { fleet }),
      });
      const offer = yield* host
        .offerPairing({
          lookupUrl,
          payload: pairingUrl,
          ttlMs: Math.max(1, Duration.toMillis(DateTime.distance(now, issued.expiresAt))),
        })
        .pipe(
          Effect.tapError(() => revoke),
          Effect.mapError((cause) => new PairingWordsOfferError({ cause })),
        );
      const watcher = yield* links.streamChanges.pipe(
        Stream.filter((change) => change.type === "pairingLinkRemoved" && change.id === issued.id),
        Stream.runHead,
        Effect.andThen(Effect.sync(offer.cancel)),
        Effect.forkDetach({ startImmediately: true }),
      );
      runFork(
        Effect.promise(() => offer.outcome).pipe(
          Effect.flatMap((outcome) => (outcome === "paired" ? Effect.void : revoke)),
          Effect.ensuring(Fiber.interrupt(watcher)),
        ),
      );
      const active = yield* auth
        .listPairingLinks()
        .pipe(Effect.tapError(() => Effect.sync(offer.cancel)));
      if (!active.some((link) => link.id === issued.id)) {
        offer.cancel();
        return yield* new EnvironmentAuth.ServerAuthPairingLinkCreationError({
          cause: "Pairing link was removed during publication",
        });
      }
      return {
        id: issued.id,
        words: formatPairingWords({ words: offer.words, lookupUrl }),
        pairingUrl,
        expiresAt: issued.expiresAt,
        ...(issued.subject === undefined ? {} : { subject: issued.subject }),
      };
    },
  );

  return PairingWords.of({ create });
});

export const layer = Layer.effect(PairingWords, make);
