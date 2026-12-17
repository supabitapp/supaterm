import {
  AURA_BLOOM,
  ERROR_AURA,
  FLOATING_AMPLITUDE,
  GOLD_AURA,
  type BoltAura,
} from "@supaterm/brand/aura";
import { BOLT_SHAPE, drawBolt, type Square } from "@supaterm/brand/bolt";
import { bySteps, gradientLine, stepColour } from "@supaterm/brand/draw";
import { BOLT_STATES, strikeSwell } from "@supaterm/brand/motions";
import { ERROR, GOLD, type BoltPalette } from "@supaterm/brand/palette";

export const MAC_INSTALLER_BOLT_FILE_NAME = "bolt.json";

const round = (value: number) => Math.round(value * 10) / 10;

// Squares as flat x, y, size runs, one per colour step, to keep the file small.
const steps = (squares: ReadonlyArray<Square>) =>
  bySteps(squares).map((step) =>
    step.flatMap((square) => [round(square.x), round(square.y), round(square.size)]),
  );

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
        gain: motion === "strike" ? round(strikeSwell(t)) : 1,
        steps: steps(drawBolt(BOLT_SHAPE, { name: motion, t, amplitude: FLOATING_AMPLITUDE })),
      };
    }),
  };
}

/** B's frames for the installer, drawn by the same brand code as the website's hero. */
export const macInstallerBolt = () => ({
  height: BOLT_SHAPE.height,
  bloom: AURA_BLOOM.map(([radius, strength, layer]) => ({ radius, strength, layer })),
  rest: steps(drawBolt()),
  thinking: animation("thinking", 30, { ...GOLD, glow: null }, GOLD_AURA),
  // errglitch steps 48 times a loop, so 20 frames a second shows every step.
  error: animation("error", 20, ERROR, ERROR_AURA),
});
