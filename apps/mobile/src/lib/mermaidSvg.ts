import { processColor } from "react-native";
import type { XmlAST } from "react-native-svg";

const XML_ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};

// react-native-svg parses "smaller" as a number (0px on iOS, an exception on Android) and only
// shifts sub/super with font tables. Pele lays out "smaller" at 1/1.2 of the label size; the
// shifts are the usual 1/5 down and 1/3 up of that label size.
const NATIVE_KEYWORDS = new Map([
  ["fontSize:smaller", "0.83em"],
  ["baselineShift:sub", "-0.24em"],
  ["baselineShift:super", "0.4em"],
]);

function channels(color: string) {
  const value = processColor(color.trim());
  if (typeof value !== "number") throw new Error("Unsupported diagram color");
  return [(value >>> 16) & 255, (value >>> 8) & 255, value & 255, (value >>> 24) / 255];
}

function mixColors(first: string, percent: string, second: string) {
  const a = channels(first);
  const b = channels(second);
  const weight = Number(percent) / 100;
  const alpha = a[3]! * weight + b[3]! * (1 - weight);
  const rgb = a
    .slice(0, 3)
    .map((channel, index) =>
      alpha ? Math.round((channel * a[3]! * weight + b[index]! * b[3]! * (1 - weight)) / alpha) : 0,
    );
  return `rgba(${rgb.join(",")},${alpha})`;
}

// A diagram sets its own palette variables, which can refer to each other and grow without end.
const MAX_RESOLVED_CHARS = 2_048;

// react-native-svg camel-cases style names, so `--pele-series-1` arrives as `-PeleSeries-1`.
function customProperty(key: string) {
  return /^-[-A-Z]/.test(key)
    ? key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
    : null;
}

export function nativeDiagramStyles(root: XmlAST, palette: Readonly<Record<string, string>>) {
  function visit(node: XmlAST, inherited: Readonly<Record<string, string>>, color: string) {
    const style = node.props.style;
    const props = { ...node.props, ...(typeof style === "object" ? style : {}) };
    const variables: Record<string, string> = { ...inherited };
    for (const [key, value] of Object.entries(props)) {
      const name = customProperty(key);
      if (name && typeof value === "string") variables[name] = value;
    }
    function resolve(value: string): string {
      let result = value;
      for (let depth = 0; depth < 16 && result.includes("var("); depth++) {
        const next = result.replace(
          /var\((--[\w-]+)(?:,\s*([^()]*))?\)/g,
          (_match, key: string, fallback: string | undefined) => {
            const replacement = variables[key] ?? fallback;
            if (replacement === undefined) throw new Error("Unknown diagram theme variable");
            return replacement;
          },
        );
        if (next === result) throw new Error("Unsupported diagram theme expression");
        if (next.length > MAX_RESOLVED_CHARS) throw new Error("Oversized diagram theme expression");
        result = next;
      }
      if (result.includes("var(")) throw new Error("Recursive diagram theme variable");
      const mix = /^color-mix\(in srgb,\s*(.+) ([\d.]+)%,\s*(.+)\)$/.exec(result);
      if (mix) result = mixColors(mix[1]!, mix[2]!, mix[3]!);
      if (result.includes("color-mix(")) throw new Error("Unsupported diagram color expression");
      return result;
    }
    const ownColor = typeof props.color === "string" ? resolve(props.color) : color;
    node.props = {};
    for (const [key, value] of Object.entries(props)) {
      if (customProperty(key) || key === "style" || key === "maxWidth" || value === undefined)
        continue;
      if (key === "height" && value === "auto") continue;
      if (typeof value === "number") {
        node.props[key] = String(value);
        continue;
      }
      if (typeof value !== "string") continue;
      // react-native-svg drops a url() paint that carries a fallback colour.
      const resolved = resolve(value)
        .replace(/\bcurrentColor\b/gi, ownColor)
        .replace(/^(url\(#[^)]+\))\s.+$/, "$1");
      node.props[key] = NATIVE_KEYWORDS.get(`${key}:${resolved}`) ?? resolved;
    }
    node.children = node.children.map((child) => {
      if (typeof child === "string") {
        return child.replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITIES[entity]!);
      }
      visit(child, variables, ownColor);
      return child;
    });
  }
  visit(root, palette, palette["--pele-fg"] ?? "#1f1f1f");
  return root;
}
