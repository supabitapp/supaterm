import { DockSignal } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as DesktopLaunchIcon from "../../app/DesktopLaunchIcon.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { PLAY_DOCK_SIGNAL_CHANNEL } from "../channels.ts";

export const playDockSignal = DesktopIpc.makeIpcMethod({
  channel: PLAY_DOCK_SIGNAL_CHANNEL,
  payload: DockSignal,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.playDockSignal")(function* (signal) {
    const app = yield* ElectronApp.ElectronApp;
    switch (signal.effect) {
      case "strike":
        // Forked into the scope the handler was registered in, so it outlives this call.
        return yield* (yield* DesktopLaunchIcon.DesktopLaunchIcon).replay;
      case "bounce":
        return yield* app.bounceDockIcon;
      case "badge":
        // Focusing the app is what clears the badge, so a focused app would keep it.
        if (Electron.BrowserWindow.getFocusedWindow() === null) {
          yield* app.setDockBadge(signal.text);
        }
    }
  }),
});
