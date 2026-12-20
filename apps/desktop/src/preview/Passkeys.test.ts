import * as NodeEvents from "node:events";
import * as native from "electron-webauthn";
import * as Fiber from "effect/Fiber";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { afterEach, beforeEach, vi } from "vite-plus/test";
import type { Session } from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import {
  PASSKEY_CANCEL_CHANNEL,
  PASSKEY_CREATE_CHANNEL,
  PASSKEY_GET_CHANNEL,
} from "./GuestProtocol.ts";
import * as Passkeys from "./Passkeys.ts";

const { configure, showMessageBox } = vi.hoisted(() => ({
  configure: vi.fn(),
  showMessageBox: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { configureWebAuthn: configure },
  BrowserWindow: {
    fromWebContents: () => ({
      isVisible: () => true,
      isFocused: () => true,
      isDestroyed: () => false,
      getNativeWindowHandle: () => Buffer.from([1]),
    }),
  },
  webContents: { fromFrame: () => undefined },
  dialog: { showMessageBox },
}));

const buildService = (
  platform: NodeJS.Platform,
  isPackaged: boolean,
  metadata: string,
  version = "15.0",
) =>
  Passkeys.make(() => version).pipe(
    Effect.provideService(DesktopEnvironment.DesktopEnvironment, {
      platform,
      isPackaged,
      appRoot: "/app",
      path: { join: (...parts: string[]) => parts.join("/") },
    } as DesktopEnvironment.DesktopEnvironment["Service"]),
    Effect.provide(FileSystem.layerNoop({ readFileString: () => Effect.succeed(metadata) })),
  );
const metadata = JSON.stringify({
  supatermWebAuthn: { touchIdKeychainAccessGroup: "TEAMID1234.com.supaterm.desktop.webauthn" },
});
const fullMetadata = JSON.stringify({
  supatermWebAuthn: {
    touchIdKeychainAccessGroup: "TEAMID1234.com.supaterm.desktop.webauthn",
    browserPasskeys: true,
  },
});

beforeEach(() => vi.resetAllMocks());

it.effect.each([
  { platform: "darwin", packaged: false, json: fullMetadata },
  { platform: "win32", packaged: true, json: fullMetadata },
  { platform: "linux", packaged: true, json: fullMetadata },
  { platform: "darwin", packaged: true, json: "{}" },
  { platform: "darwin", packaged: true, json: "invalid JSON" },
] as const)(
  "keeps native passkeys off without signed macOS metadata ($platform, $packaged)",
  ({ platform, packaged, json }) =>
    Effect.gen(function* () {
      const service = yield* buildService(platform, packaged, json);
      yield* service.configure;
      assert.isFalse(service.bridgeEnabled);
      const on = vi.fn();
      service.installSessionHandlers({ on } as unknown as Session);
      assert.equal(configure.mock.calls.length, 0);
      assert.equal(on.mock.calls.length, 1);
      assert.equal(on.mock.calls[0]?.[0], "select-webauthn-account");
    }),
);

it.effect.each(["single", "choose", "cancel", "error", "empty"] as const)(
  "settles the %s account choice once",
  (choice) =>
    Effect.gen(function* () {
      const service = yield* buildService("darwin", true, metadata);
      yield* service.configure;
      assert.deepEqual(configure.mock.calls[0], [
        { touchID: { keychainAccessGroup: "TEAMID1234.com.supaterm.desktop.webauthn" } },
      ]);
      assert.isFalse(service.bridgeEnabled);
      const on = vi.fn();
      const session = { on } as unknown as Session;
      service.installSessionHandlers(session);
      service.installSessionHandlers(session);
      assert.equal(on.mock.calls.length, 1);
      const selected = Promise.withResolvers<string | undefined>();
      const callback = vi.fn((value?: string) => selected.resolve(value));
      const accounts =
        choice === "empty"
          ? []
          : choice === "single"
            ? [{ credentialId: "one", name: "me" }]
            : [
                { credentialId: "one", name: "me" },
                { credentialId: "two", name: "work", displayName: "Work" },
              ];
      if (choice === "error") showMessageBox.mockRejectedValue(new Error("closed"));
      else showMessageBox.mockResolvedValue({ response: choice === "cancel" ? 2 : 1 });
      on.mock.calls[0]![1]({}, { accounts, relyingPartyId: "example.com", frame: null }, callback);
      assert.equal(
        yield* Effect.promise(() => selected.promise),
        choice === "single" ? "one" : choice === "choose" ? "two" : undefined,
      );
      assert.equal(callback.mock.calls.length, 1);
      if (choice === "choose")
        assert.deepEqual(showMessageBox.mock.calls[0]![0].buttons, ["me", "Work (work)", "Cancel"]);
    }),
);

const bridge = buildService(
  "darwin",
  true,
  JSON.stringify({ supatermWebAuthn: { browserPasskeys: true } }),
);
const webauthn = { createCredential: vi.fn(), getCredential: vi.fn() };
type Handler = (
  event: { readonly senderFrame: object | null },
  publicKey: unknown,
  id: number,
) => unknown;

const makeGuest = (origin = "https://accounts.example.com") => {
  const handlers = new Map<string, Handler>();
  const state = { focused: true };
  const mainFrame = { origin, isDestroyed: () => false };
  const ipc = Object.assign(new NodeEvents.EventEmitter(), {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  });
  const guest = Object.assign(new NodeEvents.EventEmitter(), {
    mainFrame,
    focusedFrame: mainFrame,
    hostWebContents: {},
    isFocused: () => state.focused,
    ipc,
  });
  const call = (channel: string, publicKey: unknown, senderFrame: object | null = mainFrame) =>
    Effect.promise(async () => handlers.get(channel)?.({ senderFrame }, publicKey, 1));
  return {
    guest: guest as unknown as Electron.WebContents,
    mainFrame,
    handlers,
    state,
    call,
    ipc,
    events: guest,
  };
};
const attestationObject = (authData: ReadonlyArray<number>) => {
  const text = (value: string) => [0x60 + value.length, ...Buffer.from(value)];
  const bytes = (value: ReadonlyArray<number>) => [0x58, value.length, ...value];
  return Buffer.from([
    0xa3,
    ...text("fmt"),
    ...text("packed"),
    ...text("attStmt"),
    0xa2,
    ...text("alg"),
    0x26,
    ...text("sig"),
    ...bytes(Array.from({ length: 70 }, () => 7)),
    ...text("authData"),
    ...bytes(authData),
  ]).toString("base64url");
};

describe("system passkeys", () => {
  beforeEach(() => {
    native.__setPlatformForTesting("darwin");
    native.__setMacosLoaderForTesting(async () => ({ ...native, ...webauthn }));
  });
  afterEach(() => {
    native.__setMacosLoaderForTesting(null);
    native.__setPlatformForTesting(null);
  });

  it.effect("keeps Touch ID available on older Macs and as an explicit per-tab choice", () =>
    Effect.gen(function* () {
      const older = yield* buildService("darwin", true, fullMetadata, "13.6");
      assert.isFalse(older.bridgeEnabled);
      yield* older.configure;
      assert.equal(configure.mock.calls.length, 1);
      const service = yield* buildService("darwin", true, fullMetadata, "14.0");
      const page = makeGuest();
      const other = makeGuest();
      const detach = service.attachGuest(page.guest);
      assert.strictEqual(service.attachGuest(page.guest), detach);
      service.attachGuest(other.guest);
      const menu = service.touchIdMenuItem(page.guest);
      assert.isFalse(menu?.checked);
      menu?.click?.(
        { checked: true } as Electron.MenuItem,
        undefined,
        {} as Electron.KeyboardEvent,
      );
      assert.isTrue(service.touchIdMenuItem(page.guest)?.checked);
      assert.isFalse(service.touchIdMenuItem(other.guest)?.checked);
      assert.deepStrictEqual(yield* page.call(PASSKEY_GET_CHANNEL, {}), { useBrowser: true });
      assert.equal(webauthn.getCredential.mock.calls.length, 0);
      menu?.click?.(
        { checked: false } as Electron.MenuItem,
        undefined,
        {} as Electron.KeyboardEvent,
      );
      assert.isFalse(service.touchIdMenuItem(page.guest)?.checked);
      detach();
      assert.isUndefined(service.touchIdMenuItem(page.guest));
    }),
  );

  it.effect("uses the browser for both operations if the macOS module cannot load", () =>
    Effect.gen(function* () {
      native.__setMacosLoaderForTesting(async () => {
        throw new Error("Native module unavailable");
      });
      const service = yield* bridge;
      const page = makeGuest();
      service.attachGuest(page.guest);
      for (const channel of [PASSKEY_CREATE_CHANNEL, PASSKEY_GET_CHANNEL]) {
        assert.deepStrictEqual(yield* page.call(channel, { challenge: new Uint8Array([1]) }), {
          useBrowser: true,
        });
      }
    }),
  );

  it.effect("pins each guest ceremony to the origin of the frame that asked", () =>
    Effect.gen(function* () {
      const passkeys = yield* bridge;
      const { guest, handlers, call } = makeGuest();
      webauthn.getCredential.mockResolvedValue({
        success: false,
        error: "NotAllowedError",
        errorObject: new Error("native detail"),
      });

      const detach = passkeys.attachGuest(guest);
      const publicKey = { challenge: new Uint8Array([1]), rpId: "example.com" };
      const result = yield* call(PASSKEY_GET_CHANNEL, publicKey);

      assert.deepStrictEqual(result, { success: false, error: "NotAllowedError" });
      const [sentPublicKey, options] = webauthn.getCredential.mock.calls[0] ?? [];
      assert.deepStrictEqual(sentPublicKey, publicKey);
      assert.strictEqual(options.currentOrigin, "https://accounts.example.com");
      assert.strictEqual(options.topFrameOrigin, "https://accounts.example.com");
      assert.isTrue(options.isPublicSuffix("com"));
      assert.isTrue(options.isPublicSuffix("github.io"));
      assert.isFalse(options.isPublicSuffix("example.com"));
      assert.isFalse(options.isPublicSuffix("localhost"));

      yield* call(PASSKEY_GET_CHANNEL, { challenge: new Uint8Array([1]) });
      assert.strictEqual(webauthn.getCredential.mock.calls[1]?.[0].rpId, "accounts.example.com");

      const forged = yield* call(PASSKEY_CREATE_CHANNEL, publicKey, {
        origin: "https://evil.example",
      });
      assert.deepStrictEqual(forged, { success: false, error: "NotAllowedError" });
      assert.strictEqual(webauthn.createCredential.mock.calls.length, 0);

      detach();
      assert.strictEqual(handlers.size, 0);
    }),
  );

  it.effect("registers ES256 keys only and reports their real authenticator data", () =>
    Effect.gen(function* () {
      const passkeys = yield* bridge;
      const { guest, call } = makeGuest();
      passkeys.attachGuest(guest);
      webauthn.createCredential.mockResolvedValue({
        success: true,
        data: {
          credentialId: "AQ",
          clientDataJSON: "Ag",
          attestationObject: attestationObject([1, 2, 3, 4]),
          authData: Buffer.from('{"parsed":true}').toString("base64url"),
          publicKey: "BQ",
          publicKeyAlgorithm: -7,
          transports: ["hybrid", "internal"],
          extensions: {},
        },
      });
      const publicKey = {
        challenge: new Uint8Array([1]),
        user: { id: new Uint8Array([2]), name: "me@example.com", displayName: "" },
        pubKeyCredParams: [
          { type: "public-key", alg: -8 },
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
      };

      const result = yield* call(PASSKEY_CREATE_CHANNEL, publicKey);

      assert.deepStrictEqual(webauthn.createCredential.mock.calls[0]?.[0].user, {
        ...publicKey.user,
        displayName: publicKey.user.name,
      });
      assert.deepStrictEqual(webauthn.createCredential.mock.calls[0]?.[0].pubKeyCredParams, [
        { type: "public-key", alg: -7 },
      ]);
      assert.deepInclude(result, { success: true });
      const data = (result as { readonly data: Record<string, unknown> }).data;
      assert.strictEqual(data.authData, Buffer.from([1, 2, 3, 4]).toString("base64url"));
      assert.deepStrictEqual(data.transports, []);

      const unsupported = yield* call(PASSKEY_CREATE_CHANNEL, {
        ...publicKey,
        pubKeyCredParams: [{ type: "public-key", alg: -8 }],
      });
      assert.deepStrictEqual(unsupported, { success: false, error: "NotSupportedError" });
      assert.strictEqual(webauthn.createCredential.mock.calls.length, 1);

      assert.deepStrictEqual(
        yield* call(PASSKEY_CREATE_CHANNEL, {
          ...publicKey,
          pubKeyCredParams: [{ type: "unknown", alg: -7 }],
        }),
        { success: false, error: "NotSupportedError" },
      );

      const malformed = yield* call(PASSKEY_CREATE_CHANNEL, {
        ...publicKey,
        pubKeyCredParams: { type: "public-key", alg: -7 },
      });
      assert.deepStrictEqual(malformed, { success: false, error: "TypeError" });
      assert.strictEqual(webauthn.createCredential.mock.calls.length, 1);

      webauthn.createCredential.mockResolvedValueOnce({
        success: true,
        data: { credentialId: "AQ", attestationObject: Buffer.from([0x00]).toString("base64url") },
      });
      assert.deepStrictEqual(yield* call(PASSKEY_CREATE_CHANNEL, publicKey), {
        success: false,
        error: "NotAllowedError",
      });
    }),
  );

  it.effect("answers only with a credential the site allowed", () =>
    Effect.gen(function* () {
      const passkeys = yield* bridge;
      const { guest, call } = makeGuest();
      passkeys.attachGuest(guest);
      const assertion = (credentialId: string) => ({
        success: true,
        data: {
          credentialId,
          clientDataJSON: "Ag",
          authenticatorData: "Aw",
          signature: "BA",
          userHandle: "BQ",
        },
      });
      const publicKey = {
        challenge: new Uint8Array([1]),
        rpId: "example.com",
        allowCredentials: [{ type: "public-key", id: new Uint8Array([1]) }],
      };

      webauthn.getCredential.mockResolvedValueOnce(assertion("Ag"));
      const other = yield* call(PASSKEY_GET_CHANNEL, publicKey);
      assert.deepStrictEqual(other, { success: false, error: "NotAllowedError" });

      webauthn.getCredential.mockResolvedValueOnce(assertion("AQ"));
      assert.deepInclude(yield* call(PASSKEY_GET_CHANNEL, publicKey), { success: true });

      webauthn.getCredential.mockResolvedValueOnce(assertion("Ag"));
      const discoverable = yield* call(PASSKEY_GET_CHANNEL, {
        challenge: new Uint8Array([1]),
        rpId: "example.com",
      });
      assert.deepInclude(discoverable, { success: true });
    }),
  );

  it.effect("opens the sheet only for a focused, secure page with nothing else pending", () =>
    Effect.gen(function* () {
      const passkeys = yield* bridge;
      const notAllowed = { success: false, error: "NotAllowedError" };
      const publicKey = { challenge: new Uint8Array([1]), rpId: "example.com" };

      for (const origin of [
        "http://192.168.1.5:3000",
        "http://app.localhost:3000",
        "http://127.0.0.1:8000",
        "https://[::1]",
        "https://192.0.2.1",
      ]) {
        const page = makeGuest(origin);
        passkeys.attachGuest(page.guest);
        for (const channel of [PASSKEY_GET_CHANNEL, PASSKEY_CREATE_CHANNEL]) {
          assert.deepStrictEqual(yield* page.call(channel, publicKey), { useBrowser: true });
        }
      }
      assert.strictEqual(webauthn.createCredential.mock.calls.length, 0);

      const page = makeGuest();
      passkeys.attachGuest(page.guest);
      page.state.focused = false;
      assert.deepStrictEqual(yield* page.call(PASSKEY_GET_CHANNEL, publicKey), notAllowed);
      assert.strictEqual(webauthn.getCredential.mock.calls.length, 0);

      page.state.focused = true;
      let finish: (value: unknown) => void = () => {};
      const ceremonyStarted = Promise.withResolvers<void>();
      webauthn.getCredential.mockImplementationOnce(() => {
        ceremonyStarted.resolve();
        return new Promise((resolve) => (finish = resolve));
      });
      const first = yield* Effect.forkChild(page.call(PASSKEY_GET_CHANNEL, publicKey));
      yield* Effect.promise(() => ceremonyStarted.promise);
      assert.deepStrictEqual(yield* page.call(PASSKEY_GET_CHANNEL, publicKey), notAllowed);

      page.mainFrame.origin = "https://other.example";
      finish({ success: true, data: { credentialId: "AQ" } });
      assert.deepStrictEqual(yield* Fiber.join(first), notAllowed);
    }),
  );

  it.effect.each(["abort", "navigation", "detach", "destroy"] as const)(
    "cancels the native request on %s and discards its result",
    (reason) =>
      Effect.gen(function* () {
        const passkeys = yield* bridge;
        const { guest, call, mainFrame, ipc, events } = makeGuest();
        const detach = passkeys.attachGuest(guest);
        const started = Promise.withResolvers<AbortSignal>();
        webauthn.getCredential.mockImplementationOnce((_key, options) => {
          started.resolve(options.signal);
          return new Promise(() => {});
        });
        const request = yield* Effect.forkChild(
          call(PASSKEY_GET_CHANNEL, { challenge: new Uint8Array([1]) }),
        );
        const signal = yield* Effect.promise(() => started.promise);
        ipc.emit(PASSKEY_CANCEL_CHANNEL, { senderFrame: mainFrame }, 2);
        events.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
        assert.isFalse(signal.aborted);
        switch (reason) {
          case "abort":
            ipc.emit(PASSKEY_CANCEL_CHANNEL, { senderFrame: mainFrame }, 1);
            break;
          case "navigation":
            events.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
            break;
          case "detach":
            detach();
            break;
          case "destroy":
            events.emit("destroyed");
            break;
        }
        assert.isTrue(signal.aborted);
        assert.deepStrictEqual(yield* Fiber.join(request), {
          success: false,
          error: "NotAllowedError",
        });
      }),
  );
});
