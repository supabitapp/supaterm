import { FLOATING_AMPLITUDE } from "../src/aura.ts";
import { BOLT_SHAPE, drawBolt } from "../src/bolt.ts";
import { paintBolt } from "../src/canvas.ts";
import { CHANNELS, type Channel } from "../src/channels.ts";
import { BOLT_STATES, MOTIONS, type MotionName } from "../src/motions.ts";
import { ERROR, ICON, inChannel } from "../src/palette.ts";
import {
  byId,
  channelArtFor,
  DOCK_SIZE,
  secondsFor,
  unpremultiplied,
  type ChannelArt,
} from "./art.ts";
import rainbowUrl from "./rainbow.webp";

const labels = {
  still: ["Still", "Idle bolt"],
  strike: ["Strike", "Thinking"],
  lens: ["Lens", "Working"],
  scan: ["Scan", "Diagonal sweep"],
  current: ["Current", "Down the stroke"],
  twinkle: ["Twinkle", "Pixel sparkle"],
  drift: ["Drift", "Rolling wave"],
  resolve: ["Resolve", "Dithered reveal"],
  assemble: ["Assemble", "Fly together"],
  errshake: ["Shake", "Side to side"],
  errwag: ["Wag", "Pivot"],
  errglitch: ["Glitch", "Error"],
  errshort: ["Short circuit", "Power cut"],
  dock: ["Strike", "Current Dock"],
  rainbow: ["Rainbow", "Archived Dock"],
} satisfies Record<MotionName | "dock" | "rainbow", [string, string]>;
type Item = keyof typeof labels;

const overview = byId("overview");
const detail = byId("detail");
const large = byId<HTMLCanvasElement>("large");
const editor = byId<HTMLAnchorElement>("editor");
const play = byId<HTMLButtonElement>("play");
const replay = byId<HTMLButtonElement>("replay");
const speed = byId<HTMLSelectElement>("speed");
const scrub = byId<HTMLInputElement>("scrub");
const time = byId("time");
const back = byId<HTMLButtonElement>("back");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const rainbow = new Image();
rainbow.src = rainbowUrl;
const dock = document.createElement("canvas");
dock.width = dock.height = DOCK_SIZE;
const tiles = new Map<Item, HTMLCanvasElement>();
const items: Item[] = ["rainbow", "dock", ...MOTIONS];
const seconds = (item: Item) =>
  item === "rainbow" ? 2.4 : item === "dock" ? BOLT_STATES.thinking.seconds : secondsFor(item);
let selected: Item | undefined;
let channel: Channel = "prod";
let palette = ICON;
let art: ChannelArt;
const restingTime = BOLT_STATES.error.seconds * 0.35;
let elapsed = restingTime;
let playing = false;
let last = 0;
let frame = 0;
let remaining = 0;

function paint(canvas: HTMLCanvasElement, item: Item) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const size = canvas.width;
  const t = (elapsed / seconds(item)) % 1;
  ctx.clearRect(0, 0, size, size);
  if (item === "rainbow") {
    const side = rainbow.naturalWidth / 6;
    const index = Math.floor(t * 36);
    ctx.drawImage(
      rainbow,
      (index % 6) * side,
      Math.floor(index / 6) * side,
      side,
      side,
      0,
      0,
      size,
      size,
    );
  } else if (item === "dock") {
    const bitmap = art.dock.render(elapsed, 0);
    dock.getContext("2d")?.putImageData(unpremultiplied(bitmap, DOCK_SIZE), 0, 0);
    ctx.drawImage(dock, 0, 0, size, size);
  } else {
    const squares = drawBolt(BOLT_SHAPE, { name: item, t, amplitude: FLOATING_AMPLITUDE });
    paintBolt(ctx, size, squares, item.startsWith("err") ? ERROR : palette);
  }
}

function draw() {
  if (selected === undefined) {
    for (const [item, canvas] of tiles) paint(canvas, item);
    return;
  }
  paint(large, selected);
  const duration = seconds(selected);
  const position = elapsed % duration;
  scrub.value = String(position / duration);
  time.textContent = `${position.toFixed(2)} / ${duration.toFixed(2)} s`;
}

function tick(now: number) {
  if (now - last >= 1000 / 30 - 1) {
    const delta = Math.min((now - last) / 1000, 0.1) * Number(speed.value);
    elapsed += delta;
    last = now;
    remaining -= delta;
    if (remaining <= 0) {
      elapsed = restingTime;
      setPlaying(false);
      return;
    }
    draw();
  }
  frame = requestAnimationFrame(tick);
}

function setPlaying(active: boolean) {
  cancelAnimationFrame(frame);
  playing = active;
  play.textContent = active ? "Pause" : "Play";
  if (document.hidden) return;
  draw();
  if (active) {
    remaining = selected ? seconds(selected) * 3 : 3 * Math.max(...items.map(seconds));
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
}

function syncEditor() {
  editor.hidden = selected === "rainbow";
  const motion = selected === "dock" || !selected ? BOLT_STATES.thinking.motion : selected;
  editor.href = `./editor.html?motion=${motion}&channel=${channel}`;
}

function select(item: Item | undefined) {
  const previous = selected;
  selected = item;
  overview.hidden = !!item;
  detail.hidden = !item;
  syncEditor();
  if (item) {
    byId("name").textContent = labels[item].join(" · ");
    if (!previous) back.focus();
  } else if (previous) {
    tiles.get(previous)?.parentElement?.focus();
  }
  const still = item === "still";
  for (const control of [play, replay, speed, scrub]) control.disabled = still;
  const animate = !still && (playing || (previous === "still" && !reduced.matches));
  elapsed = animate ? 0 : restingTime;
  setPlaying(animate);
}

function step(direction: number) {
  if (!selected) return;
  select(items[(items.indexOf(selected) + direction + items.length) % items.length]);
}

[art] = await Promise.all([channelArtFor(channel), rainbow.decode()]);

for (const item of items) {
  const [title, subtitle] = labels[item];
  const button = document.createElement("button");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 240;
  const label = document.createElement("span");
  const caption = document.createElement("small");
  caption.textContent = subtitle;
  label.append(title, caption);
  button.append(canvas, label);
  button.addEventListener("click", () => select(item));
  const reference = item === "rainbow" || item === "dock" || item === "still";
  byId(reference ? "references" : "motions").append(button);
  tiles.set(item, canvas);
}

const channels = byId("channels");
for (const value of CHANNELS) {
  const button = document.createElement("button");
  const name = { prod: "Latest", nightly: "Nightly", dev: "Dev" }[value];
  button.textContent = button.title = name;
  button.style.setProperty("--color", inChannel(ICON, value).ink);
  button.setAttribute("aria-pressed", String(value === channel));
  button.addEventListener("click", async () => {
    channel = value;
    palette = inChannel(ICON, channel);
    document.documentElement.style.setProperty("--ink", palette.ink);
    for (const sibling of channels.children)
      sibling.setAttribute("aria-pressed", String(button === sibling));
    syncEditor();
    draw();
    const loaded = await channelArtFor(value);
    if (channel === value) {
      art = loaded;
      draw();
    }
  });
  channels.append(button);
}

back.addEventListener("click", () => select(undefined));
byId("next").addEventListener("click", () => step(1));
byId("previous").addEventListener("click", () => step(-1));
document.addEventListener("keydown", (event) => {
  if (!selected) return;
  if (event.key === "Escape") select(undefined);
  if (
    event.target === scrub ||
    event.target === speed ||
    event.metaKey ||
    event.altKey ||
    event.ctrlKey
  )
    return;
  if (event.key === "ArrowRight") step(1);
  if (event.key === "ArrowLeft") step(-1);
});
play.addEventListener("click", () => setPlaying(!playing));
replay.addEventListener("click", () => {
  elapsed = 0;
  setPlaying(true);
});
scrub.addEventListener("input", () => {
  if (!selected) return;
  elapsed = Math.min(scrub.valueAsNumber, 1 - Number.EPSILON) * seconds(selected);
  setPlaying(false);
});
document.addEventListener("visibilitychange", () => setPlaying(playing));
reduced.addEventListener("change", () => setPlaying(false));

setPlaying(!reduced.matches);
