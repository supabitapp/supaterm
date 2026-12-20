import { BOLT_GRID, BOLT_SHAPE, drawBolt, type Square } from "@supaterm/brand/bolt";
import { paintBolt } from "@supaterm/brand/canvas";
import { AURA_BLOOM, ERROR_AURA, FLOATING_AMPLITUDE, GOLD_AURA } from "@supaterm/brand/aura";
import { BOLT_STATES, smooth, strikeSwell } from "@supaterm/brand/motions";
import { ERROR, GOLD } from "@supaterm/brand/palette";

type BoltState = keyof typeof BOLT_STATES;

// B's size in its canvas, and in the aura's larger one, as a share of the frame it is drawn in.
export const BOLT_SCALE = ((564 / 1024) * (1000 / BOLT_SHAPE.height) * 1.25) / 1.6;
export const BOLT_FILL = (1.6 * BOLT_SCALE * BOLT_SHAPE.height) / 1000;
export const MARK_DOTS = BOLT_GRID.height / (BOLT_FILL * BOLT_GRID.square);
const AURA_SCALE = ((564 / 1024) * (1000 / BOLT_SHAPE.height) * 1.25) / 2.4;

let clockOffset = 0;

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
 * `data-state`, with an aura cast by its own shape. `data-loops` settles it after that many loops;
 * on the home page `cover` plays the opening zoom, while `html[data-intro]` holds the page.
 */
export function mountFloatingB(el: HTMLElement, cover: HTMLCanvasElement | null = null) {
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
  const clockAt = (now: number) => (((now / (seconds * 1000) + clockOffset) % 1) + 1) % 1;
  let phase = endless ? clockAt(performance.now()) : 0;
  let last = performance.now();
  let visible = true;
  let introOn =
    !reduce &&
    cover !== null &&
    scrollY === 0 &&
    document.documentElement.hasAttribute("data-intro");
  // Without the intro, or when it fails, the page shows at once and the live B runs.
  function skipIntro() {
    cover?.remove();
    introOn = false;
    document.documentElement.removeAttribute("data-intro");
  }
  if (cover && !introOn) skipIntro();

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
    const px = Math.round(auraCanvas.clientWidth); // soft anyway: CSS resolution is plenty, and cheap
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
    if (visible && moving && !introOn && !el.hasAttribute("data-idle")) {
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
  if (cover && introOn) {
    try {
      intro(cover);
    } catch (error) {
      skipIntro();
      throw error;
    }
  }

  // Opening zoom: from a few big pixels of B's head it pulls back on a log scale while the rest of
  // B's pixels pop in, landing exactly on the hero's B mid-strike; the live B takes over from that
  // phase. The page's background comes in over the second half, and its entrances play from the
  // landing.
  function intro(coverCanvas: HTMLCanvasElement) {
    const { left: X0, top: Y0, pitch: P, square: S } = BOLT_GRID;
    const AI = 24;
    const AJ = 4; // the pixel the zoom centres on: B's head
    const ax = X0 + P * AI + S / 2;
    const ay = Y0 + P * AJ + S / 2;
    // Out of the hero so no ancestor's stacking can sit above it; its CSS background held the page
    // until now, and from here the zoom draws the backdrop itself.
    document.body.append(coverCanvas);
    coverCanvas.style.background = "transparent";
    coverCanvas.style.display = "block";
    const cx = context2d(coverCanvas);
    const bg = getComputedStyle(document.body).backgroundColor || "#16181d";
    // The hero's own glow (index.astro .hero: an ellipse min(90vw, 640px) x 360px at 50% 330px).
    const heroEl = document.querySelector(".hero");
    const glowColour =
      heroEl && getComputedStyle(heroEl).getPropertyValue("--accent-surface").trim();
    function backdrop(W: number, H: number) {
      cx.fillStyle = bg;
      cx.fillRect(0, 0, W, H);
      if (!heroEl || !glowColour) return;
      const top = heroEl.getBoundingClientRect().top;
      const rx = Math.min(0.9 * W, 640);
      const ry = 360;
      cx.save();
      cx.translate(W / 2, top + 330);
      cx.scale(rx / ry, 1);
      const g = cx.createRadialGradient(0, 0, 0, 0, 0, ry);
      g.addColorStop(0, glowColour);
      g.addColorStop(1, "transparent");
      cx.fillStyle = g;
      cx.fillRect(-W, -H, 2 * W, 2 * H);
      cx.restore();
    }
    const HOLD = 0.06;
    const ZOOM = 0.75;
    const HAND = 0.12; // seconds
    const LAND = HOLD + ZOOM;
    // The strike's loop position at the landing: its front is two-thirds down B.
    const T_LAND = 0.25;
    const loopT = (t: number) => T_LAND + (t - LAND) / seconds; // < 0 before the loop starts: B still
    // Quick start, hard brake (quintic out), with a short ease in so the first frame doesn't jump.
    const curve = (u: number) => (1 - (1 - u) ** 5) * (0.75 + 0.25 * smooth(u / 0.08));
    // The bloom, the same one the hero draws, at the zoom's scale: rendered at 1/GQ of the screen,
    // where even the close-up's huge blurs are cheap, then scaled up smooth.
    const GQ = 8;
    const glow = document.createElement("canvas");
    const hotZ = document.createElement("canvas");
    const warmZ = document.createElement("canvas");
    const gc = context2d(glow);
    const zoomLayers = [
      [hotZ, context2d(hotZ), HOT],
      [warmZ, context2d(warmZ), WARM],
    ] as const;
    // The glow's radius grows slower than the zoom (as GROW power of it), so close up each giant pixel
    // gets its own halo with dark between, rather than B's whole glow washing the screen flat.
    const GROW = 0.3;
    // e: the zoom's progress. Close up the source is the true squares, gaps open, and the glow is
    // dimmer; by the landing it is the hero's own (gaps closed, full strength, swelling with the strike).
    function bloom(
      W: number,
      H: number,
      squares: ReadonlyArray<Square>,
      px: number,
      py: number,
      s: number,
      alpha: number,
      kEnd: number,
      e: number,
      gain: number,
    ) {
      const rs = BOLT_SHAPE.height * kEnd * (s / kEnd) ** GROW; // B's height, for the glow, in screen px
      const grow = 0.7 * e;
      const a = alpha * (0.3 + 0.7 * e);
      const gw = Math.ceil(W / GQ);
      const gh = Math.ceil(H / GQ);
      for (const c of [glow, hotZ, warmZ]) fit(c, gw, gh);
      for (const [, g, colour] of zoomLayers) {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, gw, gh);
        g.setTransform(s / GQ, 0, 0, s / GQ, (px - ax * s) / GQ, (py - ay * s) / GQ);
        g.fillStyle = colour;
        g.beginPath();
        for (const q of squares)
          g.rect(q.x - grow, q.y - grow, q.size + 2 * grow, q.size + 2 * grow);
        g.fill();
      }
      gc.globalCompositeOperation = "source-over";
      gc.filter = "none";
      gc.globalAlpha = 1;
      gc.clearRect(0, 0, gw, gh);
      gc.globalCompositeOperation = "lighter";
      for (const [radius, strength, which] of AURA_BLOOM) {
        gc.filter = `blur(${((radius * rs) / GQ).toFixed(1)}px)`;
        gc.globalAlpha = Math.min(1, strength * gain);
        gc.drawImage(which === "hot" ? hotZ : warmZ, 0, 0);
      }
      gc.filter = "none";
      cx.save();
      cx.globalCompositeOperation = "lighter";
      cx.globalAlpha = a;
      cx.imageSmoothingQuality = "high";
      cx.drawImage(glow, 0, 0, W, H);
      cx.restore();
    }
    const t0 = performance.now();
    // The bolt fills in as the camera pulls back, in dither order (a 4x4 Bayer rank per square, so
    // the fill is even, not random clumps). It opens with a quarter of B's squares, and each one pops
    // in from nothing with a little overshoot; the last land as the zoom brakes. The square it
    // starts on is always there.
    const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const backOut = (a: number) => 1 + 2.4 * (a - 1) ** 3 + 1.4 * (a - 1) ** 2;
    function arrive(squares: ReadonlyArray<Square>, u: number) {
      const fill = 0.25 + 0.75 * smooth(u / 0.55);
      const POP = 0.12; // share of squares in, and each pop's width
      return squares.map((square) => {
        const i = Math.round((square.x - X0) / P);
        const j = Math.round((square.y - Y0) / P);
        if (i === AI && j === AJ) return square;
        const rank = ((BAYER[(j & 3) * 4 + (i & 3)] ?? 0) + 0.5) / 16;
        const a = Math.min(1, Math.max(0, (fill - rank * (1 - POP)) / POP));
        if (a >= 1) return square;
        const k = Math.max(0, backOut(a));
        const size = square.size * k;
        return {
          ...square,
          x: square.x + square.size / 2 - size / 2,
          y: square.y + square.size / 2 - size / 2,
          size,
        };
      });
    }
    function target() {
      // Where the hero draws B: its canvas's centre and px per frame unit (as paintBolt maps it).
      const r = canvas.getBoundingClientRect();
      const k = (r.width / 1000) * BOLT_SCALE;
      return {
        x: r.left + r.width / 2 + (ax - 500) * k,
        y: r.top + r.height / 2 + (ay - 500) * k,
        k,
      };
    }
    let landed = false;
    function land(t: number) {
      // The live B runs on from the strike's phase right now; the page plays its entrances.
      landed = true;
      introOn = false;
      last = performance.now();
      clockOffset = loopT(t) - last / (seconds * 1000);
      phase = clockAt(last);
      document.documentElement.removeAttribute("data-intro");
      draw();
    }
    function tick(now: number) {
      try {
        zoomFrame(now);
      } catch (error) {
        skipIntro();
        throw error;
      }
    }
    function zoomFrame(now: number) {
      const W = innerWidth;
      const H = innerHeight;
      const dpr = Math.min(2, devicePixelRatio || 1);
      fit(coverCanvas, Math.round(W * dpr), Math.round(H * dpr));
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cx.clearRect(0, 0, W, H);
      const t = (now - t0) / 1000;
      if (!landed && t >= LAND) land(t);
      const end = target();
      const u = Math.min(1, Math.max(0, (t - HOLD) / ZOOM));
      const e = curve(u);
      // The page's background comes into view over the zoom's second half.
      const bgA = 1 - smooth((u - 0.45) / 0.5);
      const fade = t > LAND ? 1 - (t - LAND) / HAND : 1;
      if (fade <= 0) {
        coverCanvas.remove();
        return;
      }
      cx.globalAlpha = bgA;
      backdrop(W, H);
      cx.globalAlpha = 1;
      // Log-scale zoom: it opens with about 3.5 pixels across the screen's short side; the anchor
      // glides from the screen's centre to its place in the hero.
      const s0 = Math.min(W, H) / (3.5 * P);
      const s = s0 * (end.k / s0) ** e;
      const px = W / 2 + (end.x - W / 2) * e;
      const py = H / 2 + (end.y - H / 2) * e;
      // B's pixels at this moment of the state's loop (after landing, the live phase).
      const T = landed ? phase : loopT(t);
      const live = moving && T >= 0;
      const squares = arrive(squaresAt(live ? T : null), u);
      if (bgA > 0) bloom(W, H, squares, px, py, s, bgA * fade, end.k, e, live ? swell(T) : 1);
      // paintBolt maps frame f to size/2 + (f - 500) * size/1000 * scale: with size 1000 and scale s,
      // shift so the anchor lands on (px, py).
      cx.save();
      cx.globalAlpha = Math.max(0, fade);
      cx.translate(px - ax * s + 500 * s - 500, py - ay * s + 500 * s - 500);
      paintBolt(cx, 1000, squares, palette, s);
      cx.restore();
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
}
