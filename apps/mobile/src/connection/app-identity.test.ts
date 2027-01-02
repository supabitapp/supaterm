import { AppIdentity } from "@supaterm/client-runtime/platform";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { FleetEnrollmentId, FleetId } from "@supaterm/contracts/fleet";
import { fleetProofBytes, verifyFleetBytes } from "@supaterm/shared/fleet/records";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as AppIdentityStorage from "./app-identity";

// `keychainAccessible` is a number on device; any value shows which one was asked for.
const DEVICE_ONLY = 6;

const makeDevice = () => {
  const device = {
    keychain: new Map<string, { value: string; accessible: number | undefined }>(),
    keychainCalls: 0,
    beforeKeychainWrite: async () => {},
    file: null as string | null,
    failFileWrites: false,
  };
  const launch = Layer.build(
    AppIdentityStorage.layer(
      {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: DEVICE_ONLY,
        getItemAsync: async (key) => {
          device.keychainCalls += 1;
          return device.keychain.get(key)?.value ?? null;
        },
        setItemAsync: async (key, value, options) => {
          await device.beforeKeychainWrite();
          device.keychain.set(key, { value, accessible: options?.keychainAccessible });
        },
        deleteItemAsync: async (key) => void device.keychain.delete(key),
      },
      {
        read: async () => device.file,
        write: async (text) => {
          await Promise.resolve();
          if (device.failFileWrites) throw new Error("disk full");
          device.file = text;
        },
      },
    ).pipe(Layer.provide(SecureRandom.layerWebCrypto)),
  ).pipe(
    Effect.map((context) => ({
      identity: Context.get(context, AppIdentity.AppIdentity),
      fleet: Context.get(context, AppIdentity.FleetDocumentStore),
    })),
  );
  return { device, launch };
};

const proofInput = {
  purpose: "session",
  fleetId: FleetId.make("f".repeat(43)),
  enrollmentId: FleetEnrollmentId.make("e".repeat(43)),
  audience: EnvironmentId.make("environment-1"),
  challenge: "challenge",
} as const;

describe("mobile app identity", () => {
  it.effect("makes one device-only key at the first use and keeps it after a relaunch", () =>
    Effect.gen(function* () {
      const { device, launch } = makeDevice();
      const { identity } = yield* launch;
      expect(device.keychainCalls).toBe(0);

      const [publicKey, same] = yield* Effect.all([identity.getOrCreate, identity.getOrCreate], {
        concurrency: "unbounded",
      });
      expect(same).toBe(publicKey);
      expect([...device.keychain.values()].map(({ accessible }) => accessible)).toEqual([
        DEVICE_ONLY,
      ]);
      const before = yield* identity.prove(proofInput);

      const relaunched = yield* launch;
      expect(yield* relaunched.identity.getOrCreate).toBe(publicKey);
      const after = yield* relaunched.identity.prove(proofInput);
      for (const proof of [before, after]) {
        expect(verifyFleetBytes(publicKey, fleetProofBytes(proofInput), proof)).toBe(true);
      }

      yield* identity.reset;
      expect(yield* identity.existing).toEqual(Option.none());
      expect(yield* identity.getOrCreate).not.toBe(publicKey);
    }),
  );

  it.effect("finishes an interrupted creation before the next one looks", () =>
    Effect.gen(function* () {
      const { device, launch } = makeDevice();
      const { identity } = yield* launch;
      const writing = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const written: string[] = [];
      device.beforeKeychainWrite = async () => {
        written.push("key");
        writing.resolve();
        await release.promise;
      };
      const first = yield* Effect.forkScoped(identity.getOrCreate);
      yield* Effect.promise(() => writing.promise);
      const interrupting = yield* Effect.forkScoped(Fiber.interrupt(first), {
        startImmediately: true,
      });
      const next = yield* Effect.forkScoped(identity.getOrCreate, { startImmediately: true });
      release.resolve();
      yield* Fiber.join(interrupting);
      const key = yield* Fiber.join(next);
      expect(written).toEqual(["key"]);
      expect(yield* (yield* launch).identity.existing).toEqual(Option.some(key));
    }),
  );

  it.effect("reports a failed save and an unreadable key without replacing either", () =>
    Effect.gen(function* () {
      const { device, launch } = makeDevice();
      const { identity } = yield* launch;
      device.beforeKeychainWrite = () => Promise.reject(new Error("keychain locked"));
      expect((yield* Effect.flip(identity.getOrCreate)).reason).toBe("failed");
      expect(device.keychain.size).toBe(0);
      device.beforeKeychainWrite = async () => {};
      yield* identity.getOrCreate;

      const key = [...device.keychain.keys()][0]!;
      device.keychain.set(key, { value: "c2hvcnQ", accessible: undefined });
      expect((yield* Effect.flip(identity.getOrCreate)).reason).toBe("failed");
      expect(device.keychain.get(key)?.value).toBe("c2hvcnQ");
    }),
  );
});

describe("mobile fleet document", () => {
  it.effect("applies edits in turn and keeps the last good text when a write fails", () =>
    Effect.gen(function* () {
      const { device, launch } = makeDevice();
      const { fleet } = yield* launch;
      expect(yield* fleet.read).toBeNull();
      yield* Effect.forEach(
        ["a", "b", "c"],
        (text) => fleet.modify((raw) => `${raw ?? ""}${text}`),
        { concurrency: "unbounded" },
      );
      expect(yield* (yield* launch).fleet.read).toBe("abc");

      device.failFileWrites = true;
      expect((yield* Effect.flip(fleet.modify(() => "lost"))).reason).toBe("failed");
      device.failFileWrites = false;
      expect(yield* fleet.modify((raw) => raw)).toBe("abc");
      expect(yield* fleet.modify(() => null)).toBeNull();
      expect(yield* fleet.read).toBeNull();
    }),
  );
});
