import * as DesktopPreReadyPlatform from "./DesktopPreReadyPlatform.ts";
import * as NodeURL from "node:url";
import { promptLinkAppPath } from "@supaterm/shared/promptLinks";
import { readPairingAppLink } from "@supaterm/shared/remote";
import * as DesktopWebLinks from "./DesktopWebLinks.ts";
import * as DesktopState from "./DesktopState.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";
import { m } from "../i18n/messages.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import { isExecutableFileSync, isExecutableFileWithNode } from "@supaterm/shared/shell";

import { codexAuthDeliveryUrl, readCodexAuthHandoff } from "@supaterm/shared/codexAuthHandoff";
import { receiveCodexAuthCallback, CodexAuthCallbackError } from "./CodexAuthCallback.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import { providerAuthReturnUrl } from "@supaterm/shared/providerAuthReturnUrl";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopPreReadyFileSystem from "./DesktopPreReadyFileSystem.ts";
import * as DesktopUserData from "./DesktopUserData.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopOpenEvents from "./DesktopOpenEvents.ts";

export class DesktopDeepLinks extends Context.Service<
  DesktopDeepLinks,
  {
    readonly configure: (options?: {
      readonly relaunch?: (
        reason: string,
        execPath: string,
        reportFailure: Effect.Effect<void>,
      ) => Effect.Effect<void>;
      readonly awaitLanguageReady?: Effect.Effect<void>;
    }) => Effect.Effect<
      void,
      never,
      | ElectronApp.ElectronApp
      | ElectronDialog.ElectronDialog
      | ElectronWindow.ElectronWindow
      | DesktopWebLinks.DesktopWebLinks
      | Scope.Scope
      | DesktopOpenEvents.DesktopOpenEvents
      | DesktopState.DesktopState
    >;
  }
>()("@supaterm/desktop/app/DesktopDeepLinks") {}

const decodeLaunchInstanceMetadata = Schema.decodeUnknownOption(
  Schema.Struct({
    stageLabel: Schema.NullOr(Schema.Literal("Nightly")),
    execPath: Schema.String,
  }),
);

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronApp = yield* ElectronApp.ElectronApp;
  const shell = yield* ElectronShell.ElectronShell;

  const { userDataPath, windowsLocalStateSource, connectionCatalogPath } = environment;
  if (windowsLocalStateSource !== undefined) {
    const dialog = yield* ElectronDialog.ElectronDialog;
    yield* DesktopUserData.migrateWindowsProfileKey({
      source: windowsLocalStateSource,
      userDataPath,
      connectionCatalogPath,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, DesktopPreReadyFileSystem.make),
      Effect.provideService(Path.Path, environment.path),
      Effect.tapError((error) =>
        dialog.showErrorBox(m(msg("Supaterm failed to start")), error.message),
      ),
    );
  }
  yield* electronApp.setPath("userData", userDataPath);

  const execPath =
    environment.platform === "linux" && Option.isSome(environment.appImagePath)
      ? environment.appImagePath.value
      : yield* HostProcess.ExecutablePath;
  const { baseName, stageLabel } = environment.branding;
  const isPrimaryInstance = yield* electronApp.requestSingleInstanceLock({ stageLabel, execPath });
  if (isPrimaryInstance) {
    // Linux registers the scheme for the current desktop name, so its entry must exist first.
    yield* DesktopPreReadyPlatform.configureAfterSingleInstanceLock();
    yield* electronApp.setAsDefaultProtocolClient(
      ElectronProtocol.getDesktopScheme(environment.isDevelopment),
    );
  } else {
    yield* (yield* DesktopPreReadyPlatform.DesktopPreReadyElectronOptions).completeForwardedLaunch;
    yield* electronApp.quit;
    return yield* Effect.interrupt;
  }
  // Chromium opens these caches at the first event-loop turn, before ready. Plain Node has none.
  if (process.versions.electron) {
    yield* DesktopUserData.clearStaleGpuCaches({
      userDataPath,
      electronVersion: process.versions.electron,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, DesktopPreReadyFileSystem.make),
      Effect.provideService(Path.Path, environment.path),
    );
  }

  return DesktopDeepLinks.of({
    configure: Effect.fn("desktop.deepLinks.configure")(function* (options) {
      const electronDialog = yield* ElectronDialog.ElectronDialog;
      const electronApp = yield* ElectronApp.ElectronApp;
      const electronWindow = yield* ElectronWindow.ElectronWindow;
      const webLinks = yield* DesktopWebLinks.DesktopWebLinks;
      const context = yield* Effect.context<ElectronWindow.ElectronWindow>();
      const runPromise = Effect.runPromiseWith(context);

      let channelSwitchPromptOpen = false;

      const incomingChannel = (additionalData: unknown) => {
        const incoming = decodeLaunchInstanceMetadata(additionalData);
        if (
          environment.isDevelopment ||
          Option.isNone(incoming) ||
          incoming.value.stageLabel === stageLabel ||
          !environment.path.isAbsolute(incoming.value.execPath)
        )
          return undefined;
        return incoming.value;
      };

      const promptChannelSwitch = (additionalData: unknown) => {
        const incoming = incomingChannel(additionalData);
        if (!incoming) return false;
        if (channelSwitchPromptOpen) return true;
        channelSwitchPromptOpen = true;
        const requestedApp = `${baseName} (${incoming.stageLabel ?? "Stable"})`;
        const runningApp = `${baseName} (${stageLabel ?? "Stable"})`;
        const targetExecPath = incoming.execPath;
        let switching = false;
        void runPromise(
          Effect.gen(function* () {
            yield* electronApp.whenReady;
            if (options?.awaitLanguageReady) yield* options.awaitLanguageReady;
            const mainWindow = yield* electronWindow.currentMainOrFirst;
            if (Option.isSome(mainWindow)) yield* electronWindow.reveal(mainWindow.value);
            const { response } = yield* electronDialog.showMessageBox(
              {
                type: "question",
                message: m(msg`Switch to ${{ requestedApp }}?`),
                detail: m(
                  msg`Switching will close ${{ runningApp }}. Commands in local terminals will stop, and running agents may be interrupted.`,
                ),
                buttons: [m(msg`Switch to ${{ requestedApp }}`), m(msg("Cancel"))],
                defaultId: 1,
                cancelId: 1,
              },
              Option.getOrUndefined(mainWindow),
            );
            if (response !== 0 || !options?.relaunch) return;
            const cannotSwitch = m(msg`Can't switch to ${{ requestedApp }}`);
            if (!(yield* Effect.promise(() => isExecutableFileWithNode(targetExecPath)))) {
              return yield* electronDialog.showErrorBox(
                cannotSwitch,
                m(msg("Check that the app is still installed and you have permission to open it.")),
              );
            }
            switching = true;
            yield* options.relaunch(
              `switch channel to ${requestedApp}`,
              targetExecPath,
              electronDialog.showErrorBox(
                cannotSwitch,
                m(
                  msg`${{ runningApp }} will close after this message. Open ${{ requestedApp }} yourself to continue.`,
                ),
              ),
            );
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not prompt to switch desktop channel", cause),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                if (!switching) channelSwitchPromptOpen = false;
              }),
            ),
          ),
        );
        return true;
      };

      const startProviderAuthHandoff = (value: string | undefined) => {
        if (!value) return false;
        const request = readCodexAuthHandoff(value, environment.isDevelopment);
        if (!request) return false;
        void runPromise(
          Effect.gen(function* () {
            yield* electronApp.whenReady;
            yield* Effect.tryPromise({
              try: () =>
                receiveCodexAuthCallback(
                  request.authorizationUrl,
                  (url) => runPromise(shell.openExternal(url)),
                  (callbackUrl) => codexAuthDeliveryUrl(request, callbackUrl),
                ),
              catch: () =>
                new CodexAuthCallbackError({
                  detail:
                    "Could not receive browser ChatGPT sign-in. Retry or use the redirect URL in the web app.",
                }),
            });
          }).pipe(
            Effect.catch(() => Effect.logWarning("Could not complete ChatGPT desktop handoff.")),
          ),
        );
        return true;
      };
      const resumeProviderAuth = (value: string | undefined) => {
        const destination = providerAuthReturnUrl(value);
        const expectedOrigin = `${ElectronProtocol.getDesktopScheme(environment.isDevelopment)}://app`;
        if (!destination?.startsWith(`${expectedOrigin}/`)) return false;
        void runPromise(
          Effect.gen(function* () {
            const mainWindow = yield* electronWindow.currentMainOrFirst;
            if (Option.isNone(mainWindow)) return;
            yield* Effect.promise(() => mainWindow.value.loadURL(destination));
            yield* electronWindow.reveal(mainWindow.value);
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not return to provider setup", cause),
            ),
          ),
        );
        return true;
      };
      const openAppLink = (value: string | undefined) => {
        if (!value || (promptLinkAppPath(value) === null && readPairingAppLink(value) === null))
          return false;
        void runPromise(webLinks.receive(value));
        return true;
      };
      const openWebLink = (value: string | undefined) => {
        if (!value || environment.platform !== "darwin" || !DesktopWebLinks.isWebLink(value))
          return false;
        void runPromise(webLinks.receive(value));
        return true;
      };
      const args = yield* HostProcess.Arguments;
      for (const value of args) {
        if (startProviderAuthHandoff(value) || openAppLink(value)) continue;
        openWebLink(value);
      }
      const appSchemePrefix = `${ElectronProtocol.getDesktopScheme(environment.isDevelopment)}://`;
      const openEvents = yield* DesktopOpenEvents.DesktopOpenEvents;
      const { quitClosedWindows } = yield* DesktopState.DesktopState;
      let relaunchAfterQuit = false;
      yield* openEvents.subscribe((event) => {
        if (event.type === "url") {
          if (
            startProviderAuthHandoff(event.url) ||
            resumeProviderAuth(event.url) ||
            openAppLink(event.url)
          )
            return;
          openWebLink(event.url);
          return;
        }
        if (event.type === "file") {
          void runPromise(webLinks.receive(NodeURL.pathToFileURL(event.path).href));
          return;
        }
        if (event.argv.includes("--supaterm-dev-supervised")) return;
        if (Ref.getUnsafe(quitClosedWindows)) {
          if (relaunchAfterQuit) return;
          relaunchAfterQuit = true;
          const target = incomingChannel(event.additionalData);
          const executable =
            target && isExecutableFileSync(target.execPath) ? target.execPath : execPath;
          Effect.runSyncWith(context)(
            electronApp.relaunch({ execPath: executable, args: event.argv.slice(1) }),
          );
          return;
        }
        if (
          event.argv.some(
            (value) =>
              startProviderAuthHandoff(value) ||
              resumeProviderAuth(value) ||
              openAppLink(value) ||
              openWebLink(value),
          )
        )
          return;
        const hasAppSchemeUrl = event.argv.some((value) =>
          value.toLowerCase().startsWith(appSchemePrefix),
        );
        if (!hasAppSchemeUrl && promptChannelSwitch(event.additionalData)) return;
        void runPromise(
          Effect.gen(function* () {
            const mainWindow = yield* electronWindow.currentMainOrFirst;
            if (Option.isSome(mainWindow)) yield* electronWindow.reveal(mainWindow.value);
          }),
        );
      });
    }),
  });
});

export const layer = Layer.effect(DesktopDeepLinks, make);
