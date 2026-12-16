export type Rgb = readonly [number, number, number];

export const parseHex = (hex: string): Rgb => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

export const toHex = (rgb: Rgb) =>
  `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

export const mixHex = (from: string, to: string, t: number) => {
  const a = parseHex(from);
  const b = parseHex(to);
  return toHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
};

/** The HSV hue of `rgb` in degrees, or undefined for a grey. */
export const hueOf = ([r, g, b]: Rgb) => {
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (chroma === 0) return undefined;
  const sector =
    max === r ? ((g - b) / chroma) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return (sector * 60 + 360) % 360;
};

/** `rgb` turned `degrees` round the HSV hue circle, its saturation and value kept. */
export const rotateHue = (rgb: Rgb, degrees: number): Rgb => {
  const hue = hueOf(rgb);
  if (hue === undefined) return rgb;
  const min = Math.min(...rgb);
  const chroma = Math.max(...rgb) - min;
  const sector = ((((hue + degrees) % 360) + 360) % 360) / 60;
  const x = chroma * (1 - Math.abs((sector % 2) - 1));
  const [r, g, b] =
    sector < 1
      ? [chroma, x, 0]
      : sector < 2
        ? [x, chroma, 0]
        : sector < 3
          ? [0, chroma, x]
          : sector < 4
            ? [0, x, chroma]
            : sector < 5
              ? [x, 0, chroma]
              : [chroma, 0, x];
  return [Math.round(r + min), Math.round(g + min), Math.round(b + min)];
};
