const LIFT_MS = 700;
const KEYCAP_BEGIN_MS = 40;
const KEYCAP_MS = 300;
const AURA_BEGIN_MS = 150;
const AURA_MS = 550;
const CONTENT_BEGIN_MS = 240;
const CONTENT_MS = 440;
const CONTENT_RISE = 8;
export const WELCOME_INTRO_MS = 800;

// B's first strike waits for it to lift from the splash.
const STRIKE_BEGIN_MS = 380;
const STRIKE_IN_MS = 120;
const REST_MS = 400;
// The website's hero bobs 3.5% of its mark, and B fills 69% of that mark.
const FLOAT_REACH = 0.035 / 0.69;
const FLOAT_MS = 5200;

function step(ms: number, begin: number, length: number) {
  "worklet";
  return Math.max(0, Math.min(1, (ms - begin) / length));
}
function smooth(t: number) {
  "worklet";
  return t * t * (3 - 2 * t);
}
function easeOut(t: number) {
  "worklet";
  return 1 - (1 - t) ** 3;
}

/** How far B still is from its slot, measured from where the launch splash drew it. */
export function splashLift(ms: number) {
  "worklet";
  return 1 - smooth(step(ms, 0, LIFT_MS));
}

export function keycapOpacity(ms: number) {
  "worklet";
  return 1 - smooth(step(ms, KEYCAP_BEGIN_MS, KEYCAP_MS));
}

export function auraOpacity(ms: number) {
  "worklet";
  return smooth(step(ms, AURA_BEGIN_MS, AURA_MS));
}

export function contentOpacity(ms: number) {
  "worklet";
  return easeOut(step(ms, CONTENT_BEGIN_MS, CONTENT_MS));
}

export function contentRise(ms: number) {
  "worklet";
  return CONTENT_RISE * (1 - easeOut(step(ms, CONTENT_BEGIN_MS, CONTENT_MS)));
}

/** How long B plays for strikes that take `strikesMs`: it waits, strikes, then comes to rest. */
export function playDuration(strikesMs: number) {
  return STRIKE_BEGIN_MS + strikesMs + REST_MS;
}

/** Milliseconds into the strikes, `ms` into a play. */
export function strikeTime(ms: number) {
  "worklet";
  return Math.max(0, ms - STRIKE_BEGIN_MS);
}

function resting(ms: number, playMs: number) {
  "worklet";
  return smooth(step(ms, playMs - REST_MS, REST_MS));
}

/** How much of the strike shows `ms` into a play: none before it begins or once B rests. */
export function strikeOpacity(ms: number, playMs: number) {
  "worklet";
  return Math.min(smooth(step(ms, STRIKE_BEGIN_MS, STRIKE_IN_MS)), 1 - resting(ms, playMs));
}

/** B's bob `ms` into a play, for a B `boltHeight` tall. It ends where it began. */
export function floatOffset(ms: number, playMs: number, boltHeight: number) {
  "worklet";
  const bob = Math.sin((ms / FLOAT_MS) * 2 * Math.PI) * FLOAT_REACH * boltHeight;
  return bob * (1 - resting(ms, playMs));
}
