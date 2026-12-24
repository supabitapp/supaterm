import { BOLT_GRID } from "@supaterm/brand/bolt";
import { DockSignal } from "@supaterm/contracts";
import { compileDotFormula } from "@supaterm/shared/dotFormula";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as DesktopLaunchIcon from "../../app/DesktopLaunchIcon.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { PLAY_DOCK_SIGNAL_CHANNEL } from "../channels.ts";

const COLUMNS = BOLT_GRID.rows[0].length;
const ROWS = BOLT_GRID.rows.length;

/**
 * A positive value lights a pixel by that much; a negative one shrinks it by that much. `hue`
 * places it on the colour wheel, once around per whole number.
 */
function dotAnimation(formula: string, hue?: string): DesktopLaunchIcon.DotAnimation | undefined {
  const compiled = compileDotFormula(formula);
  const colour = hue === undefined ? undefined : compileDotFormula(hue, { wraps: true });
  if (!compiled.ok || colour?.ok === false) return undefined;
  return (t) =>
    ({ i, j, along }, n) => {
      const input = { t, i, j, x: i / (COLUMNS - 1), y: j / (ROWS - 1), along, n };
      const value = compiled.evaluate(input);
      return {
        dx: 0,
        presence: 1 + Math.min(0, value),
        glow: Math.max(0, value),
        scale: 1,
        ...(colour ? { hue: 360 * colour.evaluate(input) } : {}),
      };
    };
}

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
      case "formula": {
        // The server refuses a formula that does not compile, so one here came from an older one.
        const dots = dotAnimation(signal.formula, signal.hue);
        if (dots === undefined) return;
        return yield* (yield* DesktopLaunchIcon.DesktopLaunchIcon).playDots(dots);
      }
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
