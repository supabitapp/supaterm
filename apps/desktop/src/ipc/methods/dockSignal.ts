import { BOLT_GRID } from "@supaterm/brand/bolt";
import { compileMotion } from "@supaterm/brand/motions";
import { DockSignal } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopLaunchIcon from "../../app/DesktopLaunchIcon.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { PLAY_DOCK_SIGNAL_CHANNEL } from "../channels.ts";

const COLUMNS = BOLT_GRID.rows[0].length;
const ROWS = BOLT_GRID.rows.length;

/**
 * An agent's formulas as a motion: its value lights a pixel when positive and shrinks it when
 * negative, and `hue` places it on the colour wheel, once around per whole number.
 */
function dotAnimation(formula: string, hue?: string): DesktopLaunchIcon.DotAnimation | undefined {
  const compiled = compileMotion(`
    x = i / ${COLUMNS - 1};
    y = j / ${ROWS - 1};
    value = clamp(${formula}, -1, 1);
    glow = max(0, value);
    presence = 1 + min(0, value)
    ${hue === undefined ? "" : `; hue = 360 * fract(${hue})`}`);
  if (!compiled.ok) return undefined;
  return (t) => (cell, n) => compiled.move(cell, n, t, 1);
}

export const playDockSignal = DesktopIpc.makeIpcMethod({
  channel: PLAY_DOCK_SIGNAL_CHANNEL,
  payload: DockSignal,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.playDockSignal")(function* ({ formula, hue }) {
    // The server refuses a formula that does not compile, so one here came from an older one.
    const dots = dotAnimation(formula, hue);
    if (dots === undefined) return;
    // Forked into the scope the handler was registered in, so it outlives this call.
    yield* (yield* DesktopLaunchIcon.DesktopLaunchIcon).playDots(dots);
  }),
});
