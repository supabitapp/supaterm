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
const large = byId("large");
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
const tiles = new Map<Item, HTMLElement>();
const items: Item[] = ["rainbow", "dock", ...MOTIONS];
const seconds = (item: Item) =>
  item === "rainbow" ? 2.4 : item === "dock" ? BOLT_STATES.thinking.seconds : secondsFor(item);
let selected: Item | undefined;
let channel: Channel = "prod";
let palette = ICON;
let art: ChannelArt;
const restingTime = BOLT_STATES.error.seconds * 0.35;
let elapsed = restingTime;
let playing = !reduced.matches;
let loops: Animation[] = [];
let timeline: number | undefined;
let revision = 0;

function paint(canvas: HTMLCanvasElement, item: Item, t: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const size = canvas.width;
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
    const bitmap = art.dock.render(t * seconds(item), 0);
    dock.getContext("2d")?.putImageData(unpremultiplied(bitmap, DOCK_SIZE), 0, 0);
    ctx.drawImage(dock, 0, 0, size, size);
  } else {
    const squares = drawBolt(BOLT_SHAPE, { name: item, t, amplitude: FLOATING_AMPLITUDE });
    paintBolt(ctx, size, squares, item.startsWith("err") ? ERROR : palette);
  }
}

function position() {
  return Number(loops[0]?.currentTime ?? elapsed * 1000) / 1000;
}

function updateTimeline() {
  if (!selected) return;
  const duration = seconds(selected);
  const current = position() % duration;
  scrub.value = String(current / duration);
  time.textContent = `${current.toFixed(2)} / ${duration.toFixed(2)} s`;
}

function visibleTiles(): Map<Item, HTMLElement> {
  return selected ? new Map([[selected, large]]) : tiles;
}

function poster(item: Item, viewport: HTMLElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = viewport === large ? 800 : 240;
  paint(canvas, item, (elapsed / seconds(item)) % 1);
  viewport.replaceChildren(canvas);
}

async function prepare(id: number) {
  const frame = document.createElement("canvas");
  let start = performance.now();
  for (const [item, viewport] of visibleTiles()) {
    if (item === "still") continue;
    const duration = seconds(item);
    const count = item === "rainbow" ? 36 : Math.round(duration * 24);
    const columns = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / columns);
    const size = viewport === large ? 512 : 160;
    frame.width = frame.height = size;
    const sheet = document.createElement("canvas");
    sheet.width = columns * size;
    sheet.height = rows * size;
    sheet.style.width = `${columns * 100}%`;
    const ctx = sheet.getContext("2d");
    if (!ctx) return;
    const keyframes: Keyframe[] = [];
    for (let i = 0; i < count; i++) {
      const x = i % columns;
      const y = Math.floor(i / columns);
      paint(frame, item, i / count);
      ctx.drawImage(frame, x * size, y * size);
      keyframes.push({
        offset: i / count,
        transform: `translate(${(-100 * x) / columns}%, ${(-100 * y) / rows}%)`,
        easing: "steps(1, end)",
      });
      if (performance.now() - start > 8) {
        await new Promise(requestAnimationFrame);
        if (revision !== id) return;
        start = performance.now();
      }
    }
    keyframes.push({ offset: 1, transform: "translate(0%, 0%)" });
    const loop = sheet.animate(keyframes, { duration: duration * 1000, iterations: Infinity });
    loop.currentTime = position() * 1000;
    loop.playbackRate = Number(speed.value);
    if (!playing || document.hidden) loop.pause();
    loops.push(loop);
    viewport.replaceChildren(sheet);
  }
}

function reset() {
  revision++;
  for (const loop of loops) loop.cancel();
  loops = [];
  for (const [item, viewport] of visibleTiles()) poster(item, viewport);
  if (playing && !document.hidden && selected !== "still") void prepare(revision);
  syncPlayback();
}

function syncPlayback() {
  const active = playing && !document.hidden && selected !== "still";
  play.textContent = playing && selected !== "still" ? "Pause" : "Play";
  for (const loop of loops) {
    if (active) loop.play();
    else loop.pause();
  }
  window.clearInterval(timeline);
  updateTimeline();
  if (active && selected) timeline = window.setInterval(updateTimeline, 50);
}

function setPlaying(active: boolean, seekTo?: number) {
  playing = active;
  if (seekTo !== undefined) {
    elapsed = seekTo;
    for (const loop of loops) loop.currentTime = elapsed * 1000;
  }
  if (loops.length === 0) reset();
  else syncPlayback();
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
  if (previous) large.replaceChildren();
  else for (const viewport of tiles.values()) viewport.replaceChildren();
  elapsed = playing && !still ? 0 : restingTime;
  reset();
}

function step(direction: number) {
  if (!selected) return;
  select(items[(items.indexOf(selected) + direction + items.length) % items.length]);
}

[art] = await Promise.all([channelArtFor(channel), rainbow.decode()]);

for (const item of items) {
  const [title, subtitle] = labels[item];
  const button = document.createElement("button");
  const viewport = document.createElement("span");
  viewport.className = "viewport";
  const label = document.createElement("span");
  const caption = document.createElement("small");
  caption.textContent = subtitle;
  label.append(title, caption);
  button.append(viewport, label);
  button.addEventListener("click", () => select(item));
  const reference = item === "rainbow" || item === "dock" || item === "still";
  byId(reference ? "references" : "motions").append(button);
  tiles.set(item, viewport);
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
    document.documentElement.style.setProperty("--ink", inChannel(ICON, channel).ink);
    for (const sibling of channels.children)
      sibling.setAttribute("aria-pressed", String(button === sibling));
    syncEditor();
    const loaded = await channelArtFor(value);
    if (channel === value) {
      art = loaded;
      palette = inChannel(ICON, channel);
      elapsed = position();
      reset();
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
replay.addEventListener("click", () => setPlaying(true, 0));
scrub.addEventListener("input", () => {
  if (!selected) return;
  setPlaying(false, Math.min(scrub.valueAsNumber, 1 - Number.EPSILON) * seconds(selected));
});
speed.addEventListener("change", () => {
  for (const loop of loops) loop.playbackRate = Number(speed.value);
});
document.addEventListener("visibilitychange", () => setPlaying(playing));
reduced.addEventListener("change", () => setPlaying(false));

reset();
