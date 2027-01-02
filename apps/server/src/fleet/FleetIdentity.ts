import type { FleetPublicKey, FleetSignature } from "@supaterm/contracts/fleet";
import { fleetPublicKey, signFleetBytes } from "@supaterm/shared/fleet/records";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

const SECRET_NAME = "fleet-identity";
const SECRET_BYTES = 32;

export interface FleetSigner {
  readonly publicKey: FleetPublicKey;
  readonly sign: (bytes: Uint8Array) => FleetSignature;
}

/**
 * The key this computer signs fleet records with, apart from its relay identity. A lost key is
 * only ever reported: making another here would leave a member nobody approved.
 */
export class FleetIdentity extends Context.Service<
  FleetIdentity,
  {
    readonly existing: Effect.Effect<
      Option.Option<FleetSigner>,
      ServerSecretStore.SecretStoreError
    >;
    /** For founding or joining a fleet, the only times a key may be made. */
    readonly getOrCreate: Effect.Effect<FleetSigner, ServerSecretStore.SecretStoreError>;
  }
>()("supaterm/fleet/FleetIdentity") {}

const signerOf = (secret: Uint8Array): FleetSigner => ({
  publicKey: fleetPublicKey(secret),
  sign: (bytes) => signFleetBytes(secret, bytes),
});

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  return FleetIdentity.of({
    existing: secrets
      .get(SECRET_NAME)
      .pipe(
        Effect.map(Option.filter((secret) => secret.byteLength === SECRET_BYTES)),
        Effect.map(Option.map(signerOf)),
      ),
    getOrCreate: secrets.getOrCreateRandom(SECRET_NAME, SECRET_BYTES).pipe(Effect.map(signerOf)),
  });
});

export const layer = Layer.effect(FleetIdentity, make);
