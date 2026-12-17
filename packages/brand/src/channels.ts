import { hueOf, parseHex, rotateHue, toHex, turnOklch } from "./colour.ts";

/**
 * Each channel's folder under `assets/`, how far round the HSV hue circle its gold turns, and how
 * B's bright core turns instead when the HSV turn reads too dark, as purple does.
 */
const CHANNEL_GOLD = {
  prod: { hueShift: 0, core: null },
  nightly: { hueShift: 231, core: { oklchHueShift: 215, lightnessScale: 0.85 } },
  dev: { hueShift: 141, core: null },
} as const;
export type Channel = keyof typeof CHANNEL_GOLD;
export const CHANNELS = Object.keys(CHANNEL_GOLD) as ReadonlyArray<Channel>;

// The gold is everything warm; the housing and the key's face are greys, some faintly blue.
const isGold = (hue: number | undefined) => hue !== undefined && hue < 90;

/** A `#rrggbb` colour of Latest's gold in `channel`'s hue. */
export const recolorHex = (hex: string, channel: Channel) => {
  const rgb = parseHex(hex);
  return isGold(hueOf(rgb)) ? toHex(rotateHue(rgb, CHANNEL_GOLD[channel].hueShift)) : hex;
};

/** A `#rrggbb` colour of B's pixels in `channel`'s hue, as bright as the gold reads. */
export const recolorCoreHex = (hex: string, channel: Channel) => {
  const { core } = CHANNEL_GOLD[channel];
  const rgb = parseHex(hex);
  return core && isGold(hueOf(rgb))
    ? toHex(turnOklch(rgb, core.oklchHueShift, core.lightnessScale))
    : recolorHex(hex, channel);
};
