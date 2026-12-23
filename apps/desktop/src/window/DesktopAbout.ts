import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Electron from "electron";
import { msg } from "gt-i18n";

import * as DesktopAppIdentity from "../app/DesktopAppIdentity.ts";
import { iconChannel } from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { escapeHtml, renderHtml } from "../DesktopHtml.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { m } from "../i18n/messages.ts";
import { ABOUT_WINDOW_CHANNEL } from "../ipc/channels.ts";
import aboutTemplate from "./about.html?raw";

export class DesktopAbout extends Context.Service<
  DesktopAbout,
  {
    /** Opens the About window, or brings the open one forward. */
    readonly show: Effect.Effect<void, ElectronWindow.ElectronWindowCreateError>;
  }
>()("@supaterm/desktop/window/DesktopAbout") {}

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const identity = yield* DesktopAppIdentity.DesktopAppIdentity;
  const electronShell = yield* ElectronShell.ElectronShell;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let open: Electron.BrowserWindow | undefined;

  const show = Effect.gen(function* () {
    if (open && !open.isDestroyed()) return yield* electronWindow.reveal(open);
    const { appVersion, displayName } = environment;
    const commit = Option.getOrElse(yield* identity.commitHash, () => "");
    const year = String(DateTime.getPartUtc(yield* DateTime.now, "year"));
    const title = m(msg`About ${{ appName: displayName }}`);
    const window = yield* electronWindow.create(
      {
        width: 340,
        height: 440,
        show: false,
        title,
        titleBarStyle: "hiddenInset",
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        backgroundColor: "#0e0e10",
        webPreferences: {
          preload: environment.path.join(environment.dirname, "about-preload.cjs"),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      },
      { auxiliary: true },
    );
    open = window;
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.webContents.ipc.on(ABOUT_WINDOW_CHANNEL, (_event, action: unknown) => {
      if (action === "close") window.close();
      if (action === "copy") {
        runFork(electronShell.copyText(`${displayName} ${appVersion} ${commit}`.trim()));
      }
    });
    window.once("ready-to-show", () => {
      if (!window.isDestroyed()) window.show();
    });
    const html = renderHtml(aboutTemplate, {
      channel: iconChannel(environment),
      title: escapeHtml(title),
      name: escapeHtml(displayName),
      version: escapeHtml(m(msg`Version ${{ version: appVersion }}`)),
      commit: escapeHtml(commit),
      copy: escapeHtml(m(msg("Copy version"))),
      copied: escapeHtml(m(msg({ context: "confirmation, version copied" })`Copied`)),
      copyright: escapeHtml(`© ${year} Supaterm`),
    });
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  }).pipe(Effect.withSpan("desktop.about.show"));

  return DesktopAbout.of({ show });
});

export const layer = Layer.effect(DesktopAbout, make);
