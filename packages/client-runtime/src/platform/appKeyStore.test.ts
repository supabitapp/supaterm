import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { FleetEnrollmentId, FleetId } from "@supaterm/contracts/fleet";
import { admitFleetItems, fleetProofBytes, verifyFleetBytes } from "@supaterm/shared/fleet/records";
import { describe, expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { type AppKeyStore, makeAppIdentity } from "./appKeyStore.ts";

const memoryStore = (saved: { text: string | null }): AppKeyStore => ({
  read: Effect.sync(() => saved.text),
  readOrSave: (candidate) => Effect.sync(() => (saved.text ??= candidate)),
  remove: Effect.sync(() => {
    saved.text = null;
  }),
});

const fleetId = FleetId.make("f".repeat(43));
const enrollmentId = FleetEnrollmentId.make("e".repeat(43));
const proofInput = {
  purpose: "session",
  fleetId,
  enrollmentId,
  audience: EnvironmentId.make("environment-1"),
  challenge: "challenge",
} as const;

describe("makeAppIdentity", () => {
  it.effect("keeps one key across launches and signs with it", () =>
    Effect.gen(function* () {
      const saved = { text: null };
      const first = yield* makeAppIdentity(memoryStore(saved));
      expect(yield* first.existing).toEqual(Option.none());
      expect((yield* Effect.flip(first.prove(proofInput))).reason).toBe("missing");

      const publicKey = yield* first.getOrCreate;
      const before = yield* first.prove(proofInput);
      const relaunched = yield* makeAppIdentity(memoryStore(saved));
      expect(yield* relaunched.getOrCreate).toBe(publicKey);
      expect(yield* relaunched.existing).toEqual(Option.some(publicKey));
      const after = yield* relaunched.prove(proofInput);
      const bytes = fleetProofBytes(proofInput);
      expect(verifyFleetBytes(publicKey, bytes, before)).toBe(true);
      expect(verifyFleetBytes(publicKey, bytes, after)).toBe(true);

      const other = yield* makeAppIdentity(memoryStore({ text: null }));
      expect(yield* other.getOrCreate).not.toBe(publicKey);
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto)),
  );

  it.effect("signs a profile as the exact text it returns", () =>
    Effect.gen(function* () {
      const identity = yield* makeAppIdentity(memoryStore({ text: null }));
      yield* identity.getOrCreate;
      const body = {
        version: 1,
        type: "profile",
        fleetId,
        enrollmentId,
        revision: 1,
        label: "Phone",
        addresses: [],
      } as const;
      const item = yield* identity.signProfile(body);
      expect(JSON.parse(item.body)).toEqual(body);
      // A profile is only admitted once its member is known, so an unknown one waits.
      expect(admitFleetItems(fleetId, new Map(), [item]).waiting).toHaveLength(1);
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto)),
  );

  it.effect("reports an unreadable key instead of replacing it, until it is reset", () =>
    Effect.gen(function* () {
      for (const text of ["not base64!", "c2hvcnQ", ""]) {
        const saved: { text: string | null } = { text };
        const identity = yield* makeAppIdentity(memoryStore(saved));
        expect((yield* Effect.flip(identity.existing)).reason).toBe("failed");
        expect((yield* Effect.flip(identity.getOrCreate)).reason).toBe("failed");
        expect((yield* Effect.flip(identity.prove(proofInput))).reason).toBe("failed");
        expect(saved.text).toBe(text);
        yield* identity.reset;
        expect(yield* identity.existing).toEqual(Option.none());
        expect(yield* identity.getOrCreate).toHaveLength(43);
      }
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto)),
  );
});
