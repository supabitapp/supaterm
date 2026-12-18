import { FLOATING_AMPLITUDE } from "@supaterm/brand/aura";
import { BOLT_SHAPE, drawBolt } from "@supaterm/brand/bolt";
import { boltInTile } from "@supaterm/brand/dock";
import { bySteps } from "@supaterm/brand/draw";
import { BOLT_STATES } from "@supaterm/brand/motions";
import { ICON } from "@supaterm/brand/palette";

export const MAC_INSTALLER_BOLT_FILE_NAME = "bolt.json";

const FPS = 30;

const round = (value: number) => Math.round(value * 10) / 10;

/**
 * B's strike as the app's boot screen paints it over the icon: only the lit pixels of each frame,
 * one flat x, y, size run per glow step above rest, placed where macOS draws B in the icon tile.
 */
export const macInstallerBolt = () => {
  const { motion, seconds } = BOLT_STATES.thinking;
  const count = Math.round(seconds * FPS);
  return {
    seconds,
    pulse: ICON.pulse,
    tile: boltInTile(1),
    frames: Array.from({ length: count }, (_, frame) =>
      bySteps(
        drawBolt(BOLT_SHAPE, { name: motion, t: frame / count, amplitude: FLOATING_AMPLITUDE }),
      )
        .slice(1)
        .map((step) =>
          step.flatMap((square) => [round(square.x), round(square.y), round(square.size)]),
        ),
    ),
  };
};
