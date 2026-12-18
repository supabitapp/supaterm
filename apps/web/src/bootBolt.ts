import { BOLT_SHAPE, drawBolt } from "@supaterm/brand/bolt";
import { paintBoltPulse, placeInIcon } from "@supaterm/brand/canvas";
import { CHANNELS } from "@supaterm/brand/channels";
import { BOLT_STATES } from "@supaterm/brand/motions";
import { ICON, inChannel } from "@supaterm/brand/palette";

// The landing page's B: its thinking state, at the hero's amplitude.
const { motion, seconds } = BOLT_STATES.thinking;
const AMPLITUDE = 0.8;

// The served bolt is drawn in the channel's gold, which tells the pulse's colour.
let pulse = ICON.pulse;
void fetch("/bolt.svg")
  .then((response) => response.text())
  .then((svg) => {
    const fill = /fill="(#[0-9a-f]{6})"/i.exec(svg)?.[1]?.toLowerCase();
    const channel = CHANNELS.find((each) => inChannel(ICON, each).ink.toLowerCase() === fill);
    if (channel) pulse = inChannel(ICON, channel).pulse;
  })
  .catch(() => {});

let target: {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly working: () => boolean;
} | null = null;
let striking = false;
// Reduce Motion stops B mid-strike, as the boot screen's CSS animations stop, and lets it resume.
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
reducedMotion.addEventListener("change", () => {
  if (target?.canvas.isConnected) strikeBolt(target.canvas, target.working);
  else target = null;
});

/**
 * B in the app icon under `canvas` strikes as the landing page's does while `working` holds, and
 * stops when it no longer does or the canvas leaves the page. One canvas strikes at a time.
 */
export function strikeBolt(canvas: HTMLCanvasElement, working: () => boolean) {
  const context = canvas.getContext("2d");
  if (!context) return;
  target = { canvas, context, working };
  if (striking || reducedMotion.matches) return;
  striking = true;
  const draw = (now: number) => {
    if (!target) {
      striking = false;
      return;
    }
    const { canvas, context, working } = target;
    const size = Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio || 1));
    if (canvas.width !== size) canvas.width = canvas.height = size;
    context.clearRect(0, 0, size, size);
    if (!canvas.isConnected || !working() || reducedMotion.matches) {
      striking = false;
      if (!reducedMotion.matches) target = null;
      return;
    }
    context.save();
    const scale = placeInIcon(context, size);
    const squares = drawBolt(BOLT_SHAPE, {
      name: motion,
      t: (now / 1000 / seconds) % 1,
      amplitude: AMPLITUDE,
    });
    paintBoltPulse(context, size, squares, pulse, scale);
    context.restore();
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}
