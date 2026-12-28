import { AuthAccessWriteScope } from "@supaterm/contracts/auth";
import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import {
  failEnvironmentAuthInvalid,
  failEnvironmentInternal,
  failManagedPolicyRefused,
  requireEnvironmentScope,
  requirePairingDelegation,
} from "../auth/http.ts";
import * as PairingWords from "./PairingWords.ts";
import * as RelayAccess from "./RelayAccess.ts";

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "relay",
  Effect.fnUntraced(function* (handlers) {
    const relay = yield* RelayAccess.RelayAccess;
    const words = yield* PairingWords.PairingWords;
    return handlers
      .handle("prepare", () =>
        requireEnvironmentScope(AuthAccessWriteScope).pipe(Effect.andThen(relay.prepare)),
      )
      .handle("pairingWords", (args) =>
        requirePairingDelegation(args.payload).pipe(
          Effect.flatMap((session) =>
            words.create(args.payload, session.sessionId, args.query.customLookup === "1"),
          ),
          Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
            failEnvironmentAuthInvalid(
              EnvironmentAuth.serverAuthCredentialReason(error),
              EnvironmentAuth.serverAuthCredentialFailureReason(error),
            ),
          ),
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("pairing_credential_issuance_failed", error),
          ),
          Effect.catchTags({
            ManagedPolicyRefusedError: failManagedPolicyRefused,
            PairingWordsOfferError: (error) =>
              failEnvironmentInternal("pairing_words_offer_failed", error),
          }),
        ),
      );
  }),
);
