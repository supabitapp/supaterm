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

const toLinear = (channel: number) => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const fromLinear = (c: number) =>
  255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

const toOklch = ([r, g, b]: Rgb) => {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    lightness: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    chroma: Math.hypot(a, bb),
    hue: (Math.atan2(bb, a) * 180) / Math.PI,
  };
};

const linearFromOklch = (lightness: number, chroma: number, hue: number) => {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ] as const;
};

const inGamut = (linear: ReadonlyArray<number>) => linear.every((c) => c >= -1e-4 && c <= 1 + 1e-4);

const chromaCeiling = (lightness: number, hue: number) => {
  let chroma = 0;
  while (chroma < 0.4 && inGamut(linearFromOklch(lightness, chroma + 0.001, hue))) chroma += 0.001;
  return chroma;
};

/**
 * `rgb` turned `degrees` round the OKLCH hue circle with its lightness scaled by `lightness`,
 * keeping how close its chroma sits to sRGB's ceiling, so it stays as vivid as it was.
 */
export const turnOklch = (rgb: Rgb, degrees: number, lightness: number): Rgb => {
  const from = toOklch(rgb);
  const target = Math.min(1, from.lightness * lightness);
  const hue = from.hue + degrees;
  const vividness = Math.min(1, from.chroma / chromaCeiling(from.lightness, from.hue));
  const linear = linearFromOklch(target, vividness * chromaCeiling(target, hue), hue);
  return [
    Math.round(fromLinear(Math.min(1, Math.max(0, linear[0])))),
    Math.round(fromLinear(Math.min(1, Math.max(0, linear[1])))),
    Math.round(fromLinear(Math.min(1, Math.max(0, linear[2])))),
  ];
};
