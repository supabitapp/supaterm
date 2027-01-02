import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@supaterm/client-runtime/connection";
import { AppIdentity, Persistence } from "@supaterm/client-runtime/platform";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { FleetEnrollmentId, FleetId } from "@supaterm/contracts/fleet";
import type { DesktopBridge } from "@supaterm/contracts/ipc";
import { fleetProofBytes, verifyFleetBytes } from "@supaterm/shared/fleet/records";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { vi } from "vite-plus/test";

import { browserCryptoLayer } from "../lib/browserCrypto";
import * as AppIdentityStorage from "./appIdentity";
import * as ConnectionStorage from "./storage";

const proofInput = {
  purpose: "session",
  fleetId: FleetId.make("f".repeat(43)),
  enrollmentId: FleetEnrollmentId.make("e".repeat(43)),
  audience: EnvironmentId.make("environment-1"),
  challenge: "challenge",
} as const;

// Each build opens its own database connection, as another tab or a relaunch does.
const openTab = Layer.build(AppIdentityStorage.layer.pipe(Layer.provide(browserCryptoLayer))).pipe(
  Effect.map((context) => ({
    identity: Context.get(context, AppIdentity.AppIdentity),
    fleet: Context.get(context, AppIdentity.FleetDocumentStore),
  })),
);

async function inCatalogStore<A>(use: (store: IDBObjectStore) => IDBRequest<A>) {
  const database = await new Promise<IDBDatabase>((resolve) => {
    const open = indexedDB.open("supaterm:connection-runtime");
    open.addEventListener("success", () => resolve(open.result));
  });
  try {
    return await new Promise<A>((resolve) => {
      const transaction = database.transaction("catalog", "readwrite");
      const request = use(transaction.objectStore("catalog"));
      transaction.addEventListener("complete", () => resolve(request.result));
    });
  } finally {
    database.close();
  }
}

const clear = Effect.gen(function* () {
  const entry = yield* ConnectionStorage.makeCatalogStoreEntries();
  yield* entry("app-key").modify(() => null);
  yield* entry("fleet").modify(() => null);
}).pipe(Effect.scoped, Effect.orDie);
const freshOrigin = Effect.acquireRelease(clear, () => clear);

const provideBridge = (bridge: Partial<DesktopBridge>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      window.desktopBridge = bridge as DesktopBridge;
    }),
    () =>
      Effect.sync(() => {
        delete window.desktopBridge;
      }),
  );

describe("browser app identity", () => {
  it.effect("opens no storage before the first use", () =>
    Effect.gen(function* () {
      yield* freshOrigin;
      using open = vi.spyOn(indexedDB, "open");
      const { identity } = yield* openTab;
      expect(open).not.toHaveBeenCalled();
      expect(yield* identity.existing).toEqual(Option.none());
      expect(open).toHaveBeenCalledTimes(1);
    }),
  );

  it.effect("gives tabs that start together one key and keeps it after a relaunch", () =>
    Effect.gen(function* () {
      yield* freshOrigin;
      const tabs = yield* Effect.all([openTab, openTab, openTab]);
      const keys = yield* Effect.all(
        tabs.flatMap(({ identity }) => [identity.getOrCreate, identity.getOrCreate]),
        { concurrency: "unbounded" },
      );
      const publicKey = keys[0]!;
      expect(new Set(keys)).toEqual(new Set([publicKey]));
      const before = yield* tabs[2]!.identity.prove(proofInput);

      const relaunched = yield* openTab;
      expect(yield* relaunched.identity.existing).toEqual(Option.some(publicKey));
      const after = yield* relaunched.identity.prove(proofInput);
      for (const proof of [before, after]) {
        expect(verifyFleetBytes(publicKey, fleetProofBytes(proofInput), proof)).toBe(true);
      }
      yield* relaunched.identity.reset;
      expect(yield* tabs[0]!.identity.existing).toEqual(Option.none());
      expect(yield* tabs[0]!.identity.getOrCreate).not.toBe(publicKey);
    }),
  );

  it.effect("settles on one key when the first use is interrupted", () =>
    Effect.gen(function* () {
      yield* freshOrigin;
      const { identity } = yield* openTab;
      const interrupted = yield* Effect.forkScoped(identity.getOrCreate, {
        startImmediately: true,
      });
      yield* Fiber.interrupt(interrupted);
      const key = yield* identity.getOrCreate;
      expect(yield* (yield* openTab).identity.existing).toEqual(Option.some(key));
    }),
  );

  it.effect("keeps an unreadable key until it is reset", () =>
    Effect.gen(function* () {
      yield* freshOrigin;
      const { identity } = yield* openTab;
      for (const unreadable of ["c2hvcnQ", { from: "a later version" }]) {
        yield* Effect.promise(() => inCatalogStore((store) => store.put(unreadable, "app-key")));
        expect((yield* Effect.flip(identity.existing)).reason).toBe("failed");
        expect((yield* Effect.flip(identity.getOrCreate)).reason).toBe("failed");
        expect(
          yield* Effect.promise(() => inCatalogStore((store) => store.get("app-key"))),
        ).toEqual(unreadable);
      }
      yield* identity.reset;
      yield* identity.getOrCreate;
    }),
  );

  it.effect("reports a failed save while ordinary pairing keeps working", () =>
    Effect.gen(function* () {
      yield* freshOrigin;
      const { identity } = yield* openTab;
      const put = IDBObjectStore.prototype.put;
      using full = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
        this: IDBObjectStore,
        value: unknown,
        key?: IDBValidKey,
      ) {
        if (key === "app-key") throw new DOMException("disk full", "QuotaExceededError");
        return put.call(this, value, key);
      });
      expect((yield* Effect.flip(identity.getOrCreate)).reason).toBe("failed");

      const storage = yield* Layer.build(ConnectionStorage.layer);
      const registrations = Context.get(storage, Persistence.ConnectionRegistrationStore);
      const environmentId = EnvironmentId.make("paired-without-fleet");
      const target = new BearerConnectionTarget({
        environmentId,
        connectionId: "direct",
        label: "Test host",
      });
      yield* registrations.register(
        new BearerConnectionRegistration({
          target,
          profile: new BearerConnectionProfile({
            environmentId,
            connectionId: target.connectionId,
            label: target.label,
            httpBaseUrl: "https://test.example.test/",
            wsBaseUrl: "wss://test.example.test/",
          }),
          credential: new BearerConnectionCredential({ token: "test-token" }),
        }),
      );
      const reopened = yield* Layer.build(ConnectionStorage.layer);
      expect(yield* Context.get(reopened, Persistence.ConnectionTargetStore).list).toContainEqual(
        target,
      );
      yield* registrations.remove(target);

      full.mockRestore();
      yield* identity.getOrCreate;
    }),
  );
});

describe("browser fleet document", () => {
  it.effect("keeps every edit made at once in several tabs", () =>
    Effect.gen(function* () {
      yield* freshOrigin;
      const tabs = yield* Effect.all([openTab, openTab]);
      const append = (text: string) => (raw: string | null) => `${raw ?? ""}${text}`;
      yield* Effect.all(
        tabs.flatMap(({ fleet }) => [fleet.modify(append("a")), fleet.modify(append("b"))]),
        { concurrency: "unbounded" },
      );
      const stored = yield* (yield* openTab).fleet.read;
      expect([...stored!].sort().join("")).toBe("aabb");
      expect(yield* tabs[0]!.fleet.modify(() => null)).toBeNull();
      expect(yield* tabs[1]!.fleet.read).toBeNull();
    }),
  );
});

describe("desktop app identity", () => {
  it.effect("never keeps the key in the page's storage", () =>
    Effect.gen(function* () {
      yield* freshOrigin;
      yield* provideBridge({});
      const old = yield* openTab;
      expect((yield* Effect.flip(old.identity.getOrCreate)).reason).toBe("unavailable");

      const unused = async () => ({ _tag: "Failed", reason: "failed" }) as const;
      yield* provideBridge({
        appIdentity: {
          existing: unused,
          signProfile: unused,
          reset: unused,
          getOrCreate: async () => ({ _tag: "Failed", reason: "unavailable" }),
          prove: () => Promise.reject(new Error("the main process stopped")),
        },
      });
      const current = yield* openTab;
      expect((yield* Effect.flip(current.identity.getOrCreate)).reason).toBe("unavailable");
      expect((yield* Effect.flip(current.identity.prove(proofInput))).reason).toBe("failed");
      expect(
        yield* Effect.promise(() => inCatalogStore((store) => store.get("app-key"))),
      ).toBeUndefined();
    }),
  );
});
