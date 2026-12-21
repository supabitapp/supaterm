import { relayHttpBaseUrl, relayPublicKey } from "@supaterm/shared/relay/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

interface Identity {
  readonly secret: Uint8Array;
  readonly address: string;
}

export class RelayIdentity extends Context.Service<
  RelayIdentity,
  {
    readonly get: Effect.Effect<Identity, ServerSecretStore.SecretStoreError>;
    readonly existing: Effect.Effect<Option.Option<Identity>, ServerSecretStore.SecretStoreError>;
  }
>()("supaterm/relay/RelayIdentity") {}

const identityOf = (secret: Uint8Array): Identity => ({
  secret,
  address: relayHttpBaseUrl(relayPublicKey(secret)),
});

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  return RelayIdentity.of({
    get: secrets.getOrCreateRandom("relay-identity", 32).pipe(Effect.map(identityOf)),
    existing: secrets.get("relay-identity").pipe(Effect.map(Option.map(identityOf))),
  });
});

export const layer = Layer.effect(RelayIdentity, make);
