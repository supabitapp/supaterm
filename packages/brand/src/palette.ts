import { recolorCoreHex, recolorHex, type Channel } from "./channels.ts";

/** Two blurred copies of B under its pixels, so the glow follows the animation. */
export interface BoltGlow {
  readonly far: string;
  readonly near: string;
  readonly farOpacity: number;
  readonly nearOpacity: number;
}

/**
 * How B is coloured: pixels at rest in `ink` (or along `gradient`, offsets 0 to 1 across B), and
 * toward `pulse` as a motion's glow passes through them.
 */
export interface BoltPalette {
  readonly ink: string;
  readonly pulse: string;
  readonly gradient: ReadonlyArray<readonly [number, string]> | null;
  readonly glow: BoltGlow | null;
}

export const GOLD: BoltPalette = {
  ink: "#FFD700",
  pulse: "#FFF6D2",
  gradient: [
    [0, "#FFEF75"],
    [0.5725, "#FFD700"],
    [1, "#FFC500"],
  ],
  glow: { far: "#FFB000", near: "#FFD000", farOpacity: 1, nearOpacity: 0.8 },
};

/** B as the app icon draws it: flat gold pixels in a softer glow. */
export const ICON: BoltPalette = {
  ink: "#FFE254",
  pulse: "#FFF6D2",
  gradient: null,
  glow: { far: "#FFB000", near: "#FFD000", farOpacity: 0.75, nearOpacity: 0.8 },
};

/** B in its error state, drawn flat. */
export const ERROR: BoltPalette = { ink: "#FF4640", pulse: "#FFC9C2", gradient: null, glow: null };

/** `palette` with its gold turned to `channel`'s hue. */
export const inChannel = (palette: BoltPalette, channel: Channel): BoltPalette => ({
  ink: recolorCoreHex(palette.ink, channel),
  pulse: recolorCoreHex(palette.pulse, channel),
  gradient:
    palette.gradient?.map(([at, colour]) => [at, recolorCoreHex(colour, channel)] as const) ?? null,
  glow: palette.glow && {
    ...palette.glow,
    far: recolorHex(palette.glow.far, channel),
    near: recolorHex(palette.glow.near, channel),
  },
});
