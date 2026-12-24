import { BOLT_GRID, BOLT_SHAPE, drawBolt, type Square } from "@supaterm/brand/bolt";
import { paintBolt } from "@supaterm/brand/canvas";
import { AURA_BLOOM, ERROR_AURA, FLOATING_AMPLITUDE, GOLD_AURA } from "@supaterm/brand/aura";
import { BOLT_STATES, strikeSwell } from "@supaterm/brand/motions";
import { ERROR, GOLD } from "@supaterm/brand/palette";

type BoltState = keyof typeof BOLT_STATES;

// B's size in its canvas, and in the aura's larger one, as a share of the frame it is drawn in.
export const BOLT_SCALE = ((564 / 1024) * (1000 / BOLT_SHAPE.height) * 1.25) / 1.6;
const BOLT_FILL = (1.6 * BOLT_SCALE * BOLT_SHAPE.height) / 1000;
export const MARK_DOTS = BOLT_GRID.height / (BOLT_FILL * BOLT_GRID.square);
const AURA_SCALE = ((564 / 1024) * (1000 / BOLT_SHAPE.height) * 1.25) / 2.4;

const isBoltState = (state: string | undefined): state is BoltState =>
  state !== undefined && state in BOLT_STATES;

// A canvas starts 300x150, so a square one must be sized by both sides.
const fit = (canvas: HTMLCanvasElement, width: number, height = width) => {
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
};

const context2d = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No 2D canvas context");
  return context;
};

/**
 * B floating in `el` (a `.floating-b` holding `canvas.fb-aura` and `canvas.fb-b`), in its
 * `data-state`, with an aura cast by its own shape. `data-loops` settles it after that many loops.
 */
export function mountFloatingB(el: HTMLElement) {
  const state: BoltState = isBoltState(el.dataset.state) ? el.dataset.state : "thinking";
  const { motion, seconds } = BOLT_STATES[state];
  const err = state === "error";
  const palette = err ? ERROR : { ...GOLD, glow: null };
  const boltCanvas = el.querySelector<HTMLCanvasElement>(".fb-b");
  const auraElement = el.querySelector<HTMLCanvasElement>(".fb-aura");
  if (!boltCanvas || !auraElement) return;
  const canvas = boltCanvas;
  const auraCanvas = auraElement;
  const ctx = context2d(canvas);
  const actx = context2d(auraCanvas);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let moving = !reduce && motion !== "still";
  // Loops left before B settles and the page stops repainting (the 404 glitches three times).
  let loopsLeft = Number(el.dataset.loops) || Infinity;
  const endless = loopsLeft === Infinity;
  const clockAt = (now: number) => (now / (seconds * 1000)) % 1;
  let phase = endless ? clockAt(performance.now()) : 0;
  let last = performance.now();
  let visible = true;
  const squaresAt = (t: number | null) =>
    t === null
      ? drawBolt()
      : drawBolt(BOLT_SHAPE, { name: motion, t, amplitude: FLOATING_AMPLITUDE });

  function size() {
    const px = Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio || 1));
    fit(canvas, px);
    return px;
  }

  // How much the strike swells the bloom: it follows the strike's front, then the twinkles.
  function swell(t: number) {
    if (motion !== "strike" || reduce) return 1;
    return strikeSwell(t);
  }

  // A bloom from B's solid silhouette, blurred four times at doubling radii and summed so the light
  // falls off with no knee. Drawn additively onto black and screened onto the page, so it has no
  // alpha banding; a faint fixed grain breaks up the 8-bit steps that remain.
  const hotCanvas = document.createElement("canvas");
  const warmCanvas = document.createElement("canvas");
  const { hot: HOT, warm: WARM } = err ? ERROR_AURA : GOLD_AURA;
  let grain: CanvasPattern | null = null;
  function grainPattern() {
    if (grain) return grain;
    const noise = document.createElement("canvas");
    noise.width = noise.height = 128;
    const g = context2d(noise);
    const image = g.createImageData(128, 128);
    for (let i = 0; i < image.data.length; i += 4) {
      const v = 128 + Math.round((Math.random() - 0.5) * 22);
      image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
      image.data[i + 3] = 255;
    }
    g.putImageData(image, 0, 0);
    grain = actx.createPattern(noise, "repeat");
    return grain;
  }

  // B's squares, each grown to its whole cell so the gaps close.
  function solid(
    g: CanvasRenderingContext2D,
    px: number,
    squares: ReadonlyArray<Square>,
    scale: number,
    colour: string,
  ) {
    const k = (px / 1000) * scale;
    g.save();
    g.translate(px / 2, px / 2);
    g.scale(k, k);
    g.translate(-500, -500);
    g.fillStyle = colour;
    for (const s of squares) g.fillRect(s.x - 0.7, s.y - 0.7, s.size + 1.4, s.size + 1.4);
    g.restore();
  }

  function aura(squares: ReadonlyArray<Square>, gain: number) {
    const px = Math.round(auraCanvas.clientWidth * 0.75);
    if (!px) return;
    fit(auraCanvas, px);
    actx.globalCompositeOperation = "source-over";
    actx.filter = "none";
    actx.globalAlpha = 1;
    actx.fillStyle = "#000";
    actx.fillRect(0, 0, px, px);
    const half = Math.ceil(px / 2);
    for (const [layer, colour] of [
      [hotCanvas, HOT],
      [warmCanvas, WARM],
    ] as const) {
      fit(layer, half);
      const g = context2d(layer);
      g.clearRect(0, 0, half, half);
      solid(g, half, squares, AURA_SCALE, colour);
    }
    const height = (BOLT_SHAPE.height * AURA_SCALE * px) / 1000; // B's height on this canvas, in px
    actx.globalCompositeOperation = "lighter";
    for (const [radius, strength, which] of AURA_BLOOM) {
      actx.filter = `blur(${(radius * height).toFixed(1)}px)`;
      actx.globalAlpha = Math.min(1, strength * gain);
      actx.drawImage(which === "hot" ? hotCanvas : warmCanvas, 0, 0, px, px);
    }
    actx.filter = "none";
    actx.globalAlpha = 0.5;
    actx.globalCompositeOperation = "overlay";
    actx.fillStyle = grainPattern() ?? "#000";
    actx.fillRect(0, 0, px, px);
    actx.globalAlpha = 1;
    actx.globalCompositeOperation = "source-over";
  }

  function draw() {
    const px = size();
    if (!px) return; // hidden (display: none): nothing to draw, and a 0-size canvas can't be drawn from
    ctx.clearRect(0, 0, px, px);
    const squares = squaresAt(moving ? phase : null);
    aura(squares, swell(phase));
    paintBolt(ctx, px, squares, palette, BOLT_SCALE);
    el.classList.add("is-live");
  }

  // Offscreen, B neither draws nor schedules frames; it picks up again when it scrolls back in.
  let scheduled = false;
  function schedule() {
    if (scheduled || !moving || !visible) return;
    scheduled = true;
    requestAnimationFrame(frame);
  }
  function frame(now: number) {
    scheduled = false;
    if (visible && moving) {
      const step = Math.min(100, now - last) / (seconds * 1000);
      loopsLeft -= step;
      if (loopsLeft <= 0) {
        // Settled: B at rest, and its float stops too.
        moving = false;
        el.classList.add("is-settled");
      } else phase = endless ? clockAt(now) : (phase + step) % 1;
      draw();
    }
    last = now;
    schedule();
  }
  new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? true;
    last = performance.now();
    schedule();
  }).observe(canvas);
  addEventListener("resize", draw);
  draw();
  schedule();
}
