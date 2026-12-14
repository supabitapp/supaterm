export type SidePulseLight = "attention" | "working" | "done" | "idle";

export const SIDE_PULSE_LED_COUNT = 8;

type RGB = readonly [number, number, number];

/** Each light's own color, `0xrrggbb`. Idle's glow also takes Working's cyan for its middle. */
export const SIDE_PULSE_COLORS: Readonly<Record<SidePulseLight, number>> = {
  attention: 0xff3a00,
  working: 0x00e5ff,
  done: 0x00ff66,
  idle: 0x006060,
};

const rgb = (color: number): RGB => [(color >> 16) & 255, (color >> 8) & 255, color & 255];
const AMBER = rgb(SIDE_PULSE_COLORS.attention);
const CYAN = rgb(SIDE_PULSE_COLORS.working);
const GREEN = rgb(SIDE_PULSE_COLORS.done);
const TEAL = rgb(SIDE_PULSE_COLORS.idle);

// The firmware spends one 60 Hz tick on a line that has no duration, such as a bare `off`.
const TICK_MS = 17;
const GLOW_LEDS: ReadonlyArray<RGB | null> = [null, null, TEAL, CYAN, CYAN, TEAL, null, null];

/** The firmware's `pulse` curve: up from dark and back over `duration`. */
const pulse = (t: number, duration: number) =>
  t <= 0 || t >= duration ? 0 : Math.sin((Math.PI * t) / duration) ** 2;

/** The firmware's `ease` curve, CSS cubic-bezier(0.25, 0.1, 0.25, 1). */
function ease(x: number): number {
  let t = x;
  for (let i = 0; i < 6; i++) {
    const s = 1 - t;
    const position = 0.75 * s * t + t * t * t;
    const slope = 0.75 * s * s + 2.25 * t * t;
    t = Math.min(1, Math.max(0, t - (position - x) / slope));
  }
  const s = 1 - t;
  return 3 * s * s * t * 0.1 + 3 * s * t * t + t * t * t;
}

/** How bright each LED is, 0 to 1, `timeMs` into the light's default effect. */
const LEVELS: Readonly<Record<SidePulseLight, (timeMs: number, led: number) => number>> = {
  attention: (timeMs) => pulse((timeMs % 1617) - TICK_MS, 1600),
  working: (timeMs, led) => pulse((timeMs % 1745) - 320 - led * 95, 760),
  done: (timeMs) => pulse((timeMs % 4017) - TICK_MS, 4000),
  idle: (timeMs) => {
    const phase = timeMs % 4000;
    return phase < 2000 ? 1 - ease(phase / 2000) : ease((phase - 2000) / 2000);
  },
};

const COLORS: Readonly<Record<SidePulseLight, (led: number) => RGB | null>> = {
  attention: () => AMBER,
  working: () => CYAN,
  done: () => GREEN,
  idle: (led) => GLOW_LEDS[led] ?? null,
};

/** A moment in each effect where its LEDs are lit, for a still picture. */
export const SIDE_PULSE_LIT_MS: Readonly<Record<SidePulseLight, number>> = {
  attention: 817,
  working: 1040,
  done: 2017,
  idle: 3990,
};

/**
 * Writes the eight LEDs' sRGB bytes into `out`, as Supaterm's default effect for `light` plays them
 * on a SidePulse `timeMs` after it starts.
 */
export function sidePulseFrame(light: SidePulseLight, timeMs: number, out: Uint8Array) {
  for (let led = 0; led < SIDE_PULSE_LED_COUNT; led++) {
    const color = COLORS[light](led);
    const level = color ? LEVELS[light](timeMs, led) : 0;
    for (let channel = 0; channel < 3; channel++) {
      out[led * 3 + channel] = Math.round((color?.[channel] ?? 0) * level);
    }
  }
}
