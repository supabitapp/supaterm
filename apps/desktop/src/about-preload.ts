import { CHANNELS } from "@supaterm/brand/channels";
import { strikeSwell } from "@supaterm/brand/motions";
import { ipcRenderer } from "electron";

import { BoltField } from "./about/BoltField.ts";
import { makeFieldPainter } from "./about/paintField.ts";
import { ABOUT_WINDOW_CHANNEL } from "./ipc/channels.ts";

const COPIED_MILLIS = 1400;
const LIGHT = 0.5;

function mountBolt(canvas: HTMLCanvasElement) {
  const channel = CHANNELS.find((each) => each === document.documentElement.dataset.channel);
  const paint = makeFieldPainter(canvas, channel ?? "prod");
  const field = new BoltField(canvas.clientWidth, canvas.clientHeight, {
    x: canvas.clientWidth / 2,
    y: 168,
  });
  const draw = () => {
    const swell = field.strike === null ? 1 : strikeSwell(field.strike);
    paint(field.squares(), LIGHT * (swell + field.charge));
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return draw();

  // Nothing repaints while B is at rest.
  let last: number | null = null;
  const frame = (now: number) => {
    const moving = field.advance(Math.min(0.05, (now - (last ?? now)) / 1000));
    draw();
    last = moving ? now : null;
    if (moving) requestAnimationFrame(frame);
  };
  const wake = () => {
    if (last !== null) return;
    last = performance.now();
    requestAnimationFrame(frame);
  };
  const at = (event: PointerEvent) => ({ x: event.offsetX, y: event.offsetY });

  canvas.addEventListener("pointermove", (event) => {
    field.hover(at(event));
    wake();
  });
  canvas.addEventListener("pointerleave", () => {
    field.hover(null);
    wake();
  });
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    field.press(at(event));
    wake();
  });
  canvas.addEventListener("lostpointercapture", () => field.release());
  field.assemble();
  wake();
}

window.addEventListener("DOMContentLoaded", () => {
  const canvas = document.querySelector("canvas");
  if (canvas) mountBolt(canvas);

  const version = document.getElementById("version");
  let copied: number | undefined;
  version?.addEventListener("click", () => {
    ipcRenderer.send(ABOUT_WINDOW_CHANNEL, "copy");
    version.dataset.copied = "";
    window.clearTimeout(copied);
    copied = window.setTimeout(() => delete version.dataset.copied, COPIED_MILLIS);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || (event.metaKey && event.key === "w")) {
      ipcRenderer.send(ABOUT_WINDOW_CHANNEL, "close");
    }
  });
});
