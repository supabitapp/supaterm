import { BOLT_SHAPE, drawBolt } from "@supaterm/brand/bolt";
import { paintBoltPulse, placeInIcon } from "@supaterm/brand/canvas";
import { CHANNELS, recolorHex } from "@supaterm/brand/channels";
import { BOLT_STATES } from "@supaterm/brand/motions";
import { ICON } from "@supaterm/brand/palette";

// The landing page's B: its thinking state, at the hero's amplitude.
const { motion, seconds } = BOLT_STATES.thinking;
const AMPLITUDE = 0.8;

// The served bolt is drawn in the channel's gold, which tells the pulse's colour.
async function channelPulse() {
  const svg = await fetch("/bolt.svg").then((response) => response.text());
  const fill = /fill="(#[0-9a-f]{6})"/i.exec(svg)?.[1]?.toLowerCase();
  const channel = CHANNELS.find((each) => recolorHex(ICON.ink, each).toLowerCase() === fill);
  return recolorHex(ICON.pulse, channel ?? "prod");
}

/**
 * While the boot screen shows a database upgrade or cleanup, B in its icon strikes as the landing
 * page's does. It stops when the work ends or the app replaces the boot screen.
 */
export function runBootBolt() {
  const canvas = document.getElementById("boot-bolt");
  if (!(canvas instanceof HTMLCanvasElement)) return;
  const context = canvas.getContext("2d");
  if (!context || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const panels = ["boot-shell-progress", "boot-cleanup"].flatMap(
    (id) => document.getElementById(id) ?? [],
  );
  const working = () => canvas.isConnected && panels.some((panel) => !panel.hidden);
  let pulse = recolorHex(ICON.pulse, "prod");
  void channelPulse().then(
    (colour) => (pulse = colour),
    () => {},
  );

  let frame = 0;
  const draw = (now: number) => {
    frame = 0;
    const size = Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio || 1));
    if (canvas.width !== size) canvas.width = canvas.height = size;
    context.clearRect(0, 0, size, size);
    if (!working()) return;
    const t = (now / 1000 / seconds) % 1;
    context.save();
    const scale = placeInIcon(context, size);
    paintBoltPulse(
      context,
      size,
      drawBolt(BOLT_SHAPE, { name: motion, t, amplitude: AMPLITUDE }),
      pulse,
      scale,
    );
    context.restore();
    frame = requestAnimationFrame(draw);
  };
  const start = () => {
    if (!frame && working()) frame = requestAnimationFrame(draw);
  };
  const observer = new MutationObserver(() => {
    if (!canvas.isConnected) observer.disconnect();
    else start();
  });
  for (const panel of panels) observer.observe(panel, { attributeFilter: ["hidden"] });
  start();
}
