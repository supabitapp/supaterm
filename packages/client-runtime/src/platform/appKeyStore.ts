import {
  fleetPublicKey,
  fleetProofBytes,
  signFleetBytes,
  signFleetItem,
} from "@supaterm/shared/fleet/records";
import { decodeBase64, encodeBase64 } from "@supaterm/shared/relay/protocol";
import type * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { type AppIdentity, AppIdentityError } from "./appIdentity.ts";

const SEED_BYTES = 32;

export type AppIdentityService = Context.Service.Shape<typeof AppIdentity>;

/** Where a platform keeps the text of this app's private key. */
export interface AppKeyStore {
  readonly read: Effect.Effect<string | null, AppIdentityError>;
  /** One atomic step: saves `candidate` only when nothing is stored, and returns what is stored. */
  readonly readOrSave: (candidate: string) => Effect.Effect<string, AppIdentityError>;
  readonly remove: Effect.Effect<void, AppIdentityError>;
}

const attempt = <A>(use: () => A) =>
  Effect.try({ try: use, catch: (cause) => new AppIdentityError({ reason: "failed", cause }) });

const decodeSeed = (stored: string) =>
  attempt(() => {
    const seed = decodeBase64(stored);
    if (seed.length !== SEED_BYTES) throw new Error(`The saved key has ${seed.length} bytes.`);
    return seed;
  });

export const makeAppIdentity = Effect.fn("AppIdentity.make")(function* (store: AppKeyStore) {
  const random = yield* SecureRandom.SecureRandom;
  const publicKeyOf = (stored: string) => Effect.map(decodeSeed(stored), fleetPublicKey);
  const sign = Effect.fn("AppIdentity.sign")(function* <A>(use: (seed: Uint8Array) => A) {
    const stored = yield* store.read;
    if (stored === null) return yield* new AppIdentityError({ reason: "missing" });
    const seed = yield* decodeSeed(stored);
    return yield* attempt(() => use(seed));
  });
  return {
    existing: store.read.pipe(
      Effect.map(Option.fromNullOr),
      Effect.flatMap((stored) => Effect.transposeOption(Option.map(stored, publicKeyOf))),
    ),
    getOrCreate: random
      .randomBytes(SEED_BYTES)
      .pipe(
        Effect.map(encodeBase64),
        Effect.flatMap(store.readOrSave),
        Effect.flatMap(publicKeyOf),
      ),
    signProfile: (body) => sign((seed) => signFleetItem(seed, body)),
    prove: (input) => sign((seed) => signFleetBytes(seed, fleetProofBytes(input))),
    reset: store.remove,
  } satisfies AppIdentityService;
});
