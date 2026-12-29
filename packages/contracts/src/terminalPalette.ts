import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const slot = Schema.optionalKey(Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i))).pipe(
  Schema.catchDecoding(() => Effect.succeedNone),
);

export const ANSI_SLOTS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;
export type AnsiSlot = (typeof ANSI_SLOTS)[number];

const AnsiColors = Schema.Struct(
  Object.fromEntries(ANSI_SLOTS.map((name) => [name, slot])) as Record<AnsiSlot, typeof slot>,
);
export type AnsiColors = typeof AnsiColors.Type;

const appearance = Schema.optionalKey(Schema.Struct({ ansi: AnsiColors })).pipe(
  Schema.catchDecoding(() => Effect.succeedNone),
);
export const ThemeTerminal = Schema.Struct({
  light: appearance,
  dark: appearance,
});
export type ThemeTerminal = typeof ThemeTerminal.Type;
