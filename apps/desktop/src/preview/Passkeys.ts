// oxlint-disable effecttsgo/global-timers -- Ceremonies settle inside IPC handlers, outside an Effect runtime.
import * as NodeNet from "node:net";
import type {
  IpcMainEvent,
  IpcMainInvokeEvent,
  Session,
  WebContents,
  WebFrameMain,
} from "electron";
import { app, BrowserWindow, dialog, webContents as electronWebContents } from "electron";
import { msg } from "gt-i18n";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { m } from "../i18n/messages.ts";
import {
  PASSKEY_CANCEL_CHANNEL,
  PASSKEY_CREATE_CHANNEL,
  PASSKEY_GET_CHANNEL,
} from "./GuestProtocol.ts";
import type { PasskeyBackend, PasskeyCeremonyContext } from "./PasskeyBackend.ts";
import { macPasskeyBackend } from "./PasskeyBackendMac.ts";
import type { PasskeyCeremonyResult } from "./PasskeyBridge.ts";

const PasskeyPackageMetadata = Schema.Struct({
  supatermWebAuthn: Schema.optional(
    Schema.Struct({
      touchIdKeychainAccessGroup: Schema.optional(Schema.String),
      browserPasskeys: Schema.optional(Schema.Boolean),
    }),
  ),
});
const decodePasskeyPackageMetadata = Schema.decodeEffect(
  Schema.fromJsonString(PasskeyPackageMetadata),
);

class PreviewPasskeysConfigureError extends Schema.TaggedError<PreviewPasskeysConfigureError>()(
  "PreviewPasskeysConfigureError",
  {
    keychainAccessGroup: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to enable Touch ID passkeys for the in-app browser (keychain group ${this.keychainAccessGroup}).`;
  }
}

export class PreviewPasskeys extends Context.Service<
  PreviewPasskeys,
  {
    readonly bridgeEnabled: boolean;
    readonly configure: Effect.Effect<void>;
    readonly installSessionHandlers: (session: Session) => void;
    readonly touchIdMenuItem: (
      guest: WebContents,
    ) => Electron.MenuItemConstructorOptions | undefined;
    readonly attachGuest: (guest: WebContents) => () => void;
  }
>()("@supaterm/desktop/preview/Passkeys/PreviewPasskeys") {}

const notAllowed: PasskeyCeremonyResult = { success: false, error: "NotAllowedError" };

const accountLabel = (account: Electron.WebAuthnAccount) =>
  account.displayName && account.name && account.displayName !== account.name
    ? `${account.displayName} (${account.name})`
    : (account.name ?? account.displayName ?? m(msg("Unnamed passkey")));

const ownerWindow = (frame: WebFrameMain | null) => {
  const contents = frame ? electronWebContents.fromFrame(frame) : undefined;
  const owner = contents?.hostWebContents ?? contents;
  return owner ? BrowserWindow.fromWebContents(owner) : null;
};

const chooseAccount = async (details: Electron.SelectWebauthnAccountDetails) => {
  if (details.accounts.length === 0) return undefined;
  const [onlyAccount] = details.accounts;
  if (details.accounts.length === 1) return onlyAccount?.credentialId;
  const options: Electron.MessageBoxOptions = {
    type: "none",
    message: m(msg("Choose a passkey")),
    detail: details.relyingPartyId,
    buttons: [...details.accounts.map(accountLabel), m(msg("Cancel"))],
    cancelId: details.accounts.length,
    defaultId: 0,
    noLink: true,
  };
  const parent = ownerWindow(details.frame);
  const { response } = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);
  return details.accounts[response]?.credentialId;
};

const NATIVE_DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const NATIVE_MAX_TIMEOUT_MS = 60 * 60 * 1000;

const ceremonyDeadline = (timeout: unknown) =>
  (typeof timeout === "number" && timeout > 0
    ? Math.min(timeout, NATIVE_MAX_TIMEOUT_MS)
    : NATIVE_DEFAULT_TIMEOUT_MS) + 5_000;

const isTrustworthyOrigin = (origin: string) => {
  if (!URL.canParse(origin)) return false;
  const { protocol, hostname } = new URL(origin);
  if (NodeNet.isIPv4(hostname) || hostname.startsWith("[")) return false;
  return protocol === "https:" || (protocol === "http:" && hostname === "localhost");
};

const backendFor = (platform: NodeJS.Platform): PasskeyBackend | undefined =>
  platform === "darwin" ? macPasskeyBackend : undefined;

export const make = Effect.fn("PreviewPasskeys.make")(function* (
  systemVersion: () => string = () => process.getSystemVersion(),
) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;

  const metadata =
    environment.platform === "darwin" && environment.isPackaged
      ? yield* fileSystem
          .readFileString(environment.path.join(environment.appRoot, "package.json"))
          .pipe(
            Effect.flatMap(decodePasskeyPackageMetadata),
            Effect.map((parsed) => parsed.supatermWebAuthn),
            Effect.orElseSucceed(() => undefined),
          )
      : undefined;
  const keychainAccessGroup = metadata?.touchIdKeychainAccessGroup;
  const backend =
    metadata?.browserPasskeys === true && Number.parseInt(systemVersion(), 10) >= 14
      ? backendFor(environment.platform)
      : undefined;
  const bridgeEnabled = backend !== undefined;
  const useTouchId = new WeakSet<WebContents>();
  const guests = new WeakMap<WebContents, () => void>();
  const sessionsWithHandlers = new WeakSet<Session>();

  return PreviewPasskeys.of({
    bridgeEnabled,
    configure: Effect.gen(function* () {
      if (keychainAccessGroup === undefined) return;
      yield* Effect.try({
        try: () => app.configureWebAuthn({ touchID: { keychainAccessGroup } }),
        catch: (cause) => new PreviewPasskeysConfigureError({ keychainAccessGroup, cause }),
      }).pipe(Effect.catch((error) => Effect.logWarning(error.message, { cause: error.cause })));
    }).pipe(Effect.withSpan("desktop.previewPasskeys.configure")),
    installSessionHandlers: (session) => {
      if (keychainAccessGroup === undefined || sessionsWithHandlers.has(session)) return;
      sessionsWithHandlers.add(session);
      session.on("select-webauthn-account", (_event, details, callback) => {
        void chooseAccount(details).then(
          (credentialId) => callback(credentialId),
          () => callback(),
        );
      });
    },
    touchIdMenuItem: (guest) => {
      if (!bridgeEnabled || !keychainAccessGroup || !guests.has(guest)) return undefined;
      return {
        type: "checkbox",
        label: m(msg("Use Device-Bound Touch ID Passkeys")),
        checked: useTouchId.has(guest),
        click: (item) => {
          if (item.checked) useTouchId.add(guest);
          else useTouchId.delete(guest);
        },
      };
    },
    attachGuest: (guest) => {
      const existing = guests.get(guest);
      if (existing) return existing;
      if (backend === undefined) return () => {};
      let pending: { id: number; controller: AbortController } | undefined;
      const abort = () => {
        pending?.controller.abort();
        pending = undefined;
      };
      const onCancel = (event: IpcMainEvent, id: unknown) => {
        if (event.senderFrame === guest.mainFrame && pending?.id === id) abort();
      };
      const onNavigate = (
        event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>,
      ) => {
        if (event.isMainFrame && !event.isSameDocument) abort();
      };
      const serve = async (
        event: IpcMainInvokeEvent,
        id: number,
        publicKey: { readonly timeout?: unknown } | undefined,
        ceremony: (context: PasskeyCeremonyContext) => Promise<PasskeyCeremonyResult>,
      ): Promise<PasskeyCeremonyResult> => {
        const frame = event.senderFrame;
        if (!frame || frame !== guest.mainFrame) return notAllowed;
        const origin = frame.origin;
        if (
          !Number.isSafeInteger(id) ||
          !isTrustworthyOrigin(origin) ||
          pending ||
          !guest.isFocused() ||
          guest.focusedFrame !== frame
        ) {
          return notAllowed;
        }
        if (typeof publicKey !== "object" || publicKey === null) {
          return { success: false, error: "TypeError" };
        }
        const host = guest.hostWebContents
          ? BrowserWindow.fromWebContents(guest.hostWebContents)
          : null;
        if (!host || host.isDestroyed() || !host.isVisible() || !host.isFocused())
          return notAllowed;

        if (useTouchId.has(guest)) return { useBrowser: true };
        const controller = new AbortController();
        const { signal } = controller;
        pending = { id, controller };
        const timer = setTimeout(() => controller.abort(), ceremonyDeadline(publicKey.timeout));
        try {
          const cancelled = new Promise<PasskeyCeremonyResult>((resolve) => {
            signal.addEventListener("abort", () => resolve(notAllowed), { once: true });
          });
          const result = await Promise.race([
            cancelled,
            ceremony({ origin, signal, nativeWindowHandle: host.getNativeWindowHandle() }),
          ]);
          const sameDocument =
            !signal.aborted &&
            !frame.isDestroyed() &&
            frame === guest.mainFrame &&
            frame.origin === origin;
          return sameDocument ? result : notAllowed;
        } catch {
          return notAllowed;
        } finally {
          clearTimeout(timer);
          if (pending?.controller === controller) pending = undefined;
        }
      };
      const ipc = guest.ipc;
      const detach = () => {
        if (guests.get(guest) !== detach) return;
        guests.delete(guest);
        abort();
        guest.off("did-start-navigation", onNavigate);
        guest.off("destroyed", detach);
        ipc.off(PASSKEY_CANCEL_CHANNEL, onCancel);
        ipc.removeHandler(PASSKEY_CREATE_CHANNEL);
        ipc.removeHandler(PASSKEY_GET_CHANNEL);
      };
      guest.on("did-start-navigation", onNavigate);
      guest.once("destroyed", detach);
      ipc.on(PASSKEY_CANCEL_CHANNEL, onCancel);
      ipc.handle(
        PASSKEY_CREATE_CHANNEL,
        (event, publicKey: PublicKeyCredentialCreationOptions, id: number) =>
          serve(event, id, publicKey, (context) => backend.create(publicKey, context)),
      );
      ipc.handle(
        PASSKEY_GET_CHANNEL,
        (event, publicKey: PublicKeyCredentialRequestOptions, id: number) =>
          serve(event, id, publicKey, (context) => backend.get(publicKey, context)),
      );
      guests.set(guest, detach);
      return detach;
    },
  });
});

export const layer = Layer.effect(PreviewPasskeys, make());
