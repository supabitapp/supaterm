import { hueOf, parseHex, rotateHue, toHex } from "./colour.ts";

/** Each channel's folder under `assets/`, and how far round the hue circle its gold turns. */
const CHANNEL_HUE_SHIFT = { prod: 0, nightly: 231, dev: 141 } as const;
export type Channel = keyof typeof CHANNEL_HUE_SHIFT;
export const CHANNELS = Object.keys(CHANNEL_HUE_SHIFT) as ReadonlyArray<Channel>;

// The gold is everything warm; the housing and the key's face are greys, some faintly blue.
const isGold = (hue: number | undefined) => hue !== undefined && hue < 90;

/** A `#rrggbb` colour of Latest's gold in `channel`'s hue. */
export const recolorHex = (hex: string, channel: Channel) => {
  const rgb = parseHex(hex);
  return isGold(hueOf(rgb)) ? toHex(rotateHue(rgb, CHANNEL_HUE_SHIFT[channel])) : hex;
};
