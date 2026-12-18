import { recolorHex, type Channel } from "./channels.ts";
import { drawBolt, BOLT_GRID } from "./bolt.ts";
import { ICON, inChannel } from "./palette.ts";
import { boltSvgParts } from "./svg.ts";

/** The app icon's Icon Composer layers, bottom to top. */
export const ICON_LAYERS = ["housing", "backlight", "key", "legend", "edge"] as const;
export type IconLayer = (typeof ICON_LAYERS)[number];

const recolorSvg = (svg: string, channel: Channel) =>
  svg.replaceAll(/#[0-9a-f]{6}\b/gi, (hex) => recolorHex(hex, channel));

/** The key's face behind B, which art without the keycap around it (Android's) sits on. */
export const KEY_FACE = "#1A1A1B";

/** What iOS's launch splash, and the Welcome screen that opens over it, sit on. */
export const SPLASH_BACKGROUND = { light: "#FFFFFF", dark: "#0A0A0A" } as const;

/** The keycap SVG's viewBox, which each layer fills edge to edge. */
export const KEYCAP_VIEW = { x: 150, y: 150, size: 724 } as const;

/** Where B sits in the keycap SVG's user space. */
export const ICON_BOLT = { centerX: 503.942, centerY: 492.17, height: 400 } as const;

const KEYCAP_GROUPS = { housing: "Housing", backlight: "Backlight", key: "Key" } as const;

function group(svg: string, id: string) {
  const start = svg.indexOf(`<g id="${id}"`);
  if (start < 0) throw new Error(`The keycap SVG has no group "${id}".`);
  const tags = /<(\/?)g\b[^>]*?(\/?)>/g;
  tags.lastIndex = start;
  let depth = 0;
  for (let tag = tags.exec(svg); tag; tag = tags.exec(svg)) {
    if (tag[1]) depth--;
    else if (!tag[2]) depth++;
    if (depth === 0) return svg.slice(start, tags.lastIndex);
  }
  throw new Error(`The keycap SVG's group "${id}" is not closed.`);
}

/**
 * `channel`'s Icon Composer layers as SVG documents the keycap SVG's size: the housing, backlight
 * and key from `keycap`, and the legend, B in its glow, from the bolt.
 */
export function iconLayerSvgs(source: string, channel: Channel) {
  const keycap = recolorSvg(source, channel);
  const open = keycap.slice(0, keycap.indexOf(">") + 1);
  const defs = keycap.slice(keycap.indexOf("<defs>"), keycap.indexOf("</defs>") + "</defs>".length);
  const document = (body: string, ownDefs = defs) => `${open}\n${body}\n${ownDefs}\n</svg>\n`;
  const bolt = boltSvgParts(drawBolt(), inChannel(ICON, channel));
  const scale = ICON_BOLT.height / BOLT_GRID.height;
  return {
    housing: document(group(keycap, KEYCAP_GROUPS.housing)),
    backlight: document(group(keycap, KEYCAP_GROUPS.backlight)),
    key: document(group(keycap, KEYCAP_GROUPS.key)),
    legend: document(
      `<g transform="translate(${ICON_BOLT.centerX} ${ICON_BOLT.centerY}) scale(${scale}) translate(-500 -500)">\n${bolt.body}\n</g>`,
      `<defs>${bolt.defs}</defs>`,
    ),
  };
}

/**
 * B in its glow on the key's face, `boltHeight` of the square's side tall and centred: the icon's
 * legend without the keycap around it, for surfaces that can't draw the keycap's depth.
 */
export function boltOnFaceSvg(channel: Channel, size: number, boltHeight: number) {
  const bolt = boltSvgParts(drawBolt(), inChannel(ICON, channel));
  const scale = (boltHeight * 1000) / BOLT_GRID.height;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1000 1000"><defs>${bolt.defs}</defs><rect width="1000" height="1000" fill="${KEY_FACE}"/><g transform="translate(500 500) scale(${scale}) translate(-500 -500)">\n${bolt.body}\n</g></svg>\n`;
}
