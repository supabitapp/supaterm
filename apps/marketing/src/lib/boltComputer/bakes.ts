export const makeCanvas = (w: number, h: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(w));
  canvas.height = Math.max(1, Math.ceil(h));
  return canvas;
};

export function context2d(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is unavailable");
  return ctx;
}

// The dark lens of an unlit LED, faintly tinted by the phosphor.
const UNLIT_LED = "rgba(71,77,53,0.16)";

/** The screen's dark phosphor and the unlit LEDs, which never change. */
export function bakeScreenBase(w: number, h: number, pitch: number, x0: number, y0: number) {
  const canvas = makeCanvas(w, h);
  const ctx = context2d(canvas);
  const g = ctx.createRadialGradient(w * 0.5, h * 0.45, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.65);
  g.addColorStop(0, "#18201b");
  g.addColorStop(1, "#070a08");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const cell = pitch * 0.8;
  const off = (pitch - cell) / 2;
  ctx.fillStyle = UNLIT_LED;
  const c0 = -Math.ceil(x0 / pitch);
  const c1 = Math.ceil((w - x0) / pitch);
  const r0 = -Math.ceil(y0 / pitch);
  const r1 = Math.ceil((h - y0) / pitch);
  for (let r = r0; r < r1; r++) {
    for (let c = c0; c < c1; c++)
      ctx.fillRect(x0 + c * pitch + off, y0 + r * pitch + off, cell, cell);
  }
  return canvas;
}

/** The glass over the LEDs: a vignette, a curved reflection, a cool sheen. */
export function bakeGlass(w: number, h: number) {
  const canvas = makeCanvas(w, h);
  const ctx = context2d(canvas);
  const vignette = ctx.createRadialGradient(
    w / 2,
    h / 2,
    Math.min(w, h) * 0.3,
    w / 2,
    h / 2,
    Math.hypot(w, h) * 0.55,
  );
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,0.5)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
  const top = ctx.createLinearGradient(0, 0, 0, h);
  top.addColorStop(0, "rgba(210,230,200,0.09)");
  top.addColorStop(0.42, "rgba(210,230,200,0.015)");
  top.addColorStop(0.43, "rgba(210,230,200,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, w, h);
  ctx.translate(w * 0.3, h * 0.2);
  ctx.scale(1, 0.45);
  const spot = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.35);
  spot.addColorStop(0, "rgba(255,255,255,0.07)");
  spot.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = spot;
  ctx.fillRect(-w, -h * 3, w * 2, h * 6);
  return canvas;
}
