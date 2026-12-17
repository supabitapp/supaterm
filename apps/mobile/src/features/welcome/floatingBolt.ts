import { WELCOME_CHANNEL } from "./welcomeArt";

export const STRIKE_FRAME_MS = 33;

const n1 = (value: number) => Math.round(value * 10) / 10;

const path = (squares: ReadonlyArray<{ x: number; y: number; size: number }>) =>
  squares
    .map(({ x, y, size }) => `M${n1(x)} ${n1(y)}h${n1(size)}v${n1(size)}h${n1(-size)}z`)
    .join("");

function draw() {
  const { BOLT_GRID, BOLT_SHAPE, drawBolt } =
    require("@supaterm/brand/bolt") as typeof import("@supaterm/brand/bolt");
  const { bySteps, GLOW_STEPS, gradientLine } =
    require("@supaterm/brand/draw") as typeof import("@supaterm/brand/draw");
  const { BOLT_STATES, strikeSwell } =
    require("@supaterm/brand/motions") as typeof import("@supaterm/brand/motions");
  const { AURA_SPAN, FLOATING_AMPLITUDE } =
    require("@supaterm/brand/aura") as typeof import("@supaterm/brand/aura");
  const { GOLD, inChannel } =
    require("@supaterm/brand/palette") as typeof import("@supaterm/brand/palette");

  const { motion, seconds } = BOLT_STATES.thinking;
  const loopMs = seconds * 1000;
  const steps = Array.from({ length: GLOW_STEPS }, (_, index) => ({
    opacity: (index + 1) / GLOW_STEPS,
    frames: [] as Array<string>,
  }));
  const swell: Array<number> = [];
  const peak = strikeSwell(0.34) - 1;
  for (let ms = 0; ms < loopMs; ms += STRIKE_FRAME_MS) {
    const t = ms / loopMs;
    const glowing = bySteps(
      drawBolt(BOLT_SHAPE, { name: motion, t, amplitude: FLOATING_AMPLITUDE }),
    );
    steps.forEach((step, index) => step.frames.push(path(glowing[index + 1] ?? [])));
    swell.push(Math.min(1, (strikeSwell(t) - 1) / peak));
  }
  const palette = inChannel(GOLD, WELCOME_CHANNEL);
  const margin = 3 * BOLT_GRID.pitch;
  return {
    /** The part of B's 1000-unit frame its drawing covers: B and the gaps a pulse lights. */
    frame: {
      x: 500 - BOLT_GRID.width / 2 - margin,
      y: 500 - BOLT_GRID.height / 2 - margin,
      width: BOLT_GRID.width + 2 * margin,
      height: BOLT_GRID.height + 2 * margin,
    },
    /** B's height in frame units, and its aura's side as a multiple of that height. */
    boltHeight: BOLT_GRID.height,
    auraSpan: AURA_SPAN,
    rest: path(drawBolt()),
    gradient: { ...gradientLine(), stops: palette.gradient ?? [[0, palette.ink] as const] },
    pulse: palette.pulse,
    /** One strike loop: per pulse step, the pixels glowing that far in each frame. */
    steps,
    /** How much the strike swells the aura in each frame, from 0 at rest to 1. */
    swell,
  };
}

export type FloatingBolt = ReturnType<typeof draw>;

let drawn: FloatingBolt | undefined;

/**
 * B as the website's hero shows it, in this build's channel. The brand's drawing code takes a few
 * milliseconds to load and a strike loop a few more to draw, so both wait for Welcome.
 */
export function floatingBolt(): FloatingBolt {
  drawn ??= draw();
  return drawn;
}
