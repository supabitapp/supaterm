import { FLOATING_AMPLITUDE } from "@supaterm/brand/aura";
import { BOLT_GRID, BOLT_SHAPE, drawBolt, type Square } from "@supaterm/brand/bolt";
import { bayer, BOLT_STATES, clamp01 } from "@supaterm/brand/motions";

// Lengths are CSS pixels, times are seconds.
const PITCH = 4;
const SCALE = PITCH / BOLT_GRID.pitch;
const STEP = 1 / 120;
const STIFFNESS = 190;
const DAMPING = 19;
const GRAVITY = 1500;
const REPEL_RADIUS = 46;
const REPEL_FORCE = 5200;
const CHARGE_PER_PRESS = 0.24;
const CHARGE_PER_SECOND = 0.85;
const CHARGE_DECAY = 0.4;
const PILE_SECONDS = 2.2;
const ASSEMBLE_SECONDS = 1.15;

export const BOLT_HEIGHT = BOLT_GRID.height * SCALE;

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Pixel {
  readonly homeX: number;
  readonly homeY: number;
  readonly rank: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** When the pixel stops falling and springs home. */
  returnsAt: number;
  piled: boolean;
}

const { motion, seconds: STRIKE_SECONDS } = BOLT_STATES.thinking;
const AT_REST = drawBolt();

/** B as loose pixels in a `width` by `height` box, each sprung to its place around `centre`. */
export class BoltField {
  readonly #height: number;
  readonly #centre: Point;
  readonly #pixels: ReadonlyArray<Pixel>;
  readonly #pile: Array<number>;
  readonly #nearest = new Map<string, Pixel>();
  #now = 0;
  #strikeAt = -Infinity;
  #pileLiftsAt = 0;
  #charge = 0;
  #pointer: Point | null = null;
  #held = false;

  constructor(width: number, height: number, centre: Point) {
    this.#height = height;
    this.#centre = centre;
    this.#pile = Array.from({ length: Math.floor(width / PITCH) }, () => 0);
    this.#pixels = AT_REST.map((square) => {
      const { x, y } = this.#home(square);
      const rank = bayer(Math.round(x / PITCH), Math.round(y / PITCH));
      return { homeX: x, homeY: y, rank, x, y, vx: 0, vy: 0, returnsAt: 0, piled: false };
    });
  }

  /** 0 to 1: how close B is to bursting. */
  get charge() {
    return this.#charge;
  }

  /** How far through its one loop the strike is, or null when B is not striking. */
  get strike() {
    const t = (this.#now - this.#strikeAt) / STRIKE_SECONDS;
    return t >= 0 && t < 1 ? t : null;
  }

  /** Starts B as a pile on the floor that rises into place and strikes. */
  assemble() {
    this.#pile.fill(0);
    this.#pileLiftsAt = this.#now + 0.2;
    this.#pixels.forEach((pixel, index) => this.#settle(pixel, (index * 37) % this.#pile.length));
    this.#strikeAt = this.#pileLiftsAt + ASSEMBLE_SECONDS;
  }

  hover(pointer: Point | null) {
    this.#pointer = pointer;
  }

  press(at: Point) {
    this.#pointer = at;
    this.#held = true;
    this.#charge += CHARGE_PER_PRESS;
    // A strike still to come waits for B to be whole.
    if (this.#strikeAt < this.#now) this.#strikeAt = this.#now;
    for (const pixel of this.#pixels) {
      if (pixel.piled) continue;
      const { x, y, distance } = away(at, pixel);
      const speed = 620 * Math.exp(-distance / 55);
      pixel.vx += x * speed;
      pixel.vy += y * speed;
    }
  }

  release() {
    this.#held = false;
  }

  /** Moves everything on by `seconds`. Returns false once B is at rest. */
  advance(seconds: number) {
    const steps = Math.max(1, Math.round(seconds / STEP));
    let moving = false;
    for (let step = 0; step < steps; step++) moving = this.#step(seconds / steps);
    return moving || this.#held || this.#charge > 0 || this.#now < this.#strikeAt + STRIKE_SECONDS;
  }

  /** B's pixels where they are now, in the box's coordinates, hotter the faster they move. */
  squares() {
    const t = this.strike;
    const drawn =
      t === null
        ? AT_REST
        : drawBolt(BOLT_SHAPE, { name: motion, t, amplitude: FLOATING_AMPLITUDE });
    const squares: Array<Square> = [];
    drawn.forEach((square, index) => {
      const home = this.#home(square);
      const pixel = this.#pixels[index] ?? this.#nearestTo(home);
      if (index >= this.#pixels.length && pixel.returnsAt > this.#now) return;
      const size = square.size * SCALE;
      const heat = clamp01(Math.hypot(pixel.vx, pixel.vy) / 1100);
      squares.push({
        ...square,
        x: home.x + pixel.x - pixel.homeX - size / 2,
        y: home.y + pixel.y - pixel.homeY - size / 2,
        size,
        glow: Math.max(square.glow, heat, this.#charge * 0.7),
      });
    });
    return squares;
  }

  #home(square: Square): Point {
    return {
      x: this.#centre.x + (square.x + square.size / 2 - 500) * SCALE,
      y: this.#centre.y + (square.y + square.size / 2 - 500) * SCALE,
    };
  }

  #nearestTo(home: Point) {
    const key = `${Math.round(home.x)},${Math.round(home.y)}`;
    const known = this.#nearest.get(key);
    if (known) return known;
    const nearest = this.#pixels.reduce((best, pixel) =>
      Math.hypot(pixel.homeX - home.x, pixel.homeY - home.y) <
      Math.hypot(best.homeX - home.x, best.homeY - home.y)
        ? pixel
        : best,
    );
    this.#nearest.set(key, nearest);
    return nearest;
  }

  #step(dt: number) {
    this.#now += dt;
    this.#charge = this.#held
      ? this.#charge + CHARGE_PER_SECOND * dt
      : Math.max(0, this.#charge - CHARGE_DECAY * dt);
    if (this.#charge >= 1) this.#burst(this.#pointer ?? this.#centre);
    let moving = false;
    for (const pixel of this.#pixels) {
      if (this.#now < pixel.returnsAt) {
        moving = true;
        if (!pixel.piled) this.#fall(pixel, dt);
        continue;
      }
      pixel.piled = false;
      this.#spring(pixel, dt);
      moving ||= Math.hypot(pixel.vx, pixel.vy) > 1;
    }
    return moving;
  }

  #burst(from: Point) {
    this.#charge = 0;
    this.#held = false;
    this.#pile.fill(0);
    this.#pileLiftsAt = this.#now + PILE_SECONDS;
    this.#strikeAt = this.#pileLiftsAt + ASSEMBLE_SECONDS;
    for (const pixel of this.#pixels) {
      const { x, y } = away(from, pixel);
      const speed = 480 + 520 * noise();
      pixel.piled = false;
      pixel.vx = x * speed;
      pixel.vy = y * speed - 260;
      pixel.returnsAt = this.#pileLiftsAt + pixel.rank * 0.4;
    }
  }

  #fall(pixel: Pixel, dt: number) {
    const right = this.#pile.length * PITCH;
    pixel.vy += GRAVITY * dt;
    pixel.x += pixel.vx * dt;
    pixel.y += pixel.vy * dt;
    if (pixel.x < 0 || pixel.x > right) {
      pixel.x = Math.min(right, Math.max(0, pixel.x));
      pixel.vx *= -0.6;
    }
    let column = Math.min(this.#pile.length - 1, Math.floor(pixel.x / PITCH));
    if (pixel.y < this.#surface(column)) return;
    if (pixel.vy > 240) {
      pixel.y = this.#surface(column);
      pixel.vy *= -0.34;
      pixel.vx *= 0.7;
      return;
    }
    for (;;) {
      const lower = [column - 1, column + 1].find(
        (side) => (this.#pile[side] ?? Infinity) < (this.#pile[column] ?? 0) - 1,
      );
      if (lower === undefined) break;
      column = lower;
    }
    this.#settle(pixel, column);
  }

  #surface(column: number) {
    return this.#height - ((this.#pile[column] ?? 0) + 0.5) * PITCH;
  }

  /** Rests `pixel` on top of `column`. The pile lifts off from its top. */
  #settle(pixel: Pixel, column: number) {
    const row = this.#pile[column] ?? 0;
    pixel.x = (column + 0.5) * PITCH;
    pixel.y = this.#surface(column);
    pixel.vx = 0;
    pixel.vy = 0;
    pixel.piled = true;
    pixel.returnsAt = this.#pileLiftsAt + 0.42 / (1 + row * 0.35) + pixel.rank * 0.12;
    this.#pile[column] = row + 1;
  }

  #spring(pixel: Pixel, dt: number) {
    let ax = (pixel.homeX - pixel.x) * STIFFNESS - pixel.vx * DAMPING;
    let ay = (pixel.homeY - pixel.y) * STIFFNESS - pixel.vy * DAMPING;
    if (this.#pointer) {
      const { x, y, distance } = away(this.#pointer, pixel);
      const near = clamp01(1 - distance / REPEL_RADIUS);
      // Holding draws B in around the pointer instead of pushing it off.
      const pull = this.#held ? -2600 * this.#charge * Math.exp(-distance / 90) : 0;
      const force = (this.#held ? 0 : REPEL_FORCE * near * near) + pull;
      ax += x * force;
      ay += y * force;
    }
    if (this.#charge > 0) {
      ax += noise() * 9000 * this.#charge ** 2;
      ay += noise() * 9000 * this.#charge ** 2;
    }
    pixel.vx += ax * dt;
    pixel.vy += ay * dt;
    pixel.x += pixel.vx * dt;
    pixel.y += pixel.vy * dt;
  }
}

// oxlint-disable-next-line effecttsgo/global-random -- Visual jitter in the About page, which has no Effect runtime.
const noise = () => Math.random() - 0.5;

function away(from: Point, to: Point) {
  const x = to.x - from.x;
  const y = to.y - from.y;
  const distance = Math.hypot(x, y);
  return { x: x / (distance || 1), y: y / (distance || 1), distance };
}
