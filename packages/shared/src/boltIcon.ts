import { BOLT } from "./boltFace.ts";

const ICON_VIEWBOX_SIZE = 24;

export const BOLT_ICON_PATH = BOLT.flatMap((row, index) =>
  Array.from(row.matchAll(/#+/g), (run) => {
    const x = (ICON_VIEWBOX_SIZE - row.length) / 2 + run.index;
    const y = (ICON_VIEWBOX_SIZE - BOLT.length) / 2 + index;
    const width = run[0].length;
    return `M${x} ${y}h${width}v1h-${width}Z`;
  }),
).join("");
