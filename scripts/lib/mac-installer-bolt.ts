import { BOLT_SHAPE, drawBolt, type Square } from "@supaterm/brand/bolt";
import { bySteps, gradientLine, stepColour } from "@supaterm/brand/draw";
import { BOLT_STATES, strikeEnvelope, type MotionName } from "@supaterm/brand/motions";
import { AURA_BLOOM, ERROR_AURA, GOLD_AURA, type BoltAura } from "@supaterm/brand/aura";
import { ERROR, GOLD, type BoltPalette } from "@supaterm/brand/palette";

export const MAC_INSTALLER_BOLT_FILE_NAME = "bolt.json";

// The website's amplitude, so the installer's B moves as the hero's does.
const AMPLITUDE = 0.8;

const round = (value: number) => Math.round(value * 10) / 10;

// Each square as x, y, size, and its glow step, flattened to keep the file small.
const flatten = (squares: ReadonlyArray<Square>) =>
  bySteps(squares).flatMap((step, index) =>
    step.flatMap((square) => [round(square.x), round(square.y), round(square.size), index]),
  );

// How much the strike swells the bloom, as the website's hero does.
const gain = (motion: MotionName, t: number) => {
  if (motion !== "strike") return 1;
  const { side, bottom } = strikeEnvelope(t);
  return round(1 + 0.7 * side + 0.35 * bottom);
};

function animation(
  state: keyof typeof BOLT_STATES,
  fps: number,
  palette: BoltPalette,
  aura: BoltAura,
) {
  const { motion, seconds } = BOLT_STATES[state];
  const count = Math.round(seconds * fps);
  const line = gradientLine(BOLT_SHAPE);
  return {
    seconds,
    colours: bySteps([]).map((_, step) => stepColour(palette.ink, palette.pulse, step)),
    gradient: palette.gradient && {
      ...line,
      stops: palette.gradient.map(([at, colour]) => ({ at, colour })),
    },
    aura,
    frames: Array.from({ length: count }, (_, frame) => {
      const t = frame / count;
      return {
        gain: gain(motion, t),
        squares: flatten(drawBolt(BOLT_SHAPE, { name: motion, t, amplitude: AMPLITUDE })),
      };
    }),
  };
}

/** B's frames for the installer, drawn by the same brand code as the website's hero. */
export const macInstallerBolt = () => ({
  height: BOLT_SHAPE.height,
  bloom: AURA_BLOOM.map(([radius, strength, layer]) => ({ radius, strength, layer })),
  rest: flatten(drawBolt()),
  thinking: animation("thinking", 30, { ...GOLD, glow: null }, GOLD_AURA),
  // errglitch steps 48 times a loop, so 20 frames a second shows every step.
  error: animation("error", 20, ERROR, ERROR_AURA),
});
