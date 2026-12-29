import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

const slot = Schema.optionalKey(Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i))).pipe(
  Schema.catchDecoding(() => Effect.succeedNone),
);

const AnsiColors = Schema.Struct({
  black: slot,
  red: slot,
  green: slot,
  yellow: slot,
  blue: slot,
  magenta: slot,
  cyan: slot,
  white: slot,
  brightBlack: slot,
  brightRed: slot,
  brightGreen: slot,
  brightYellow: slot,
  brightBlue: slot,
  brightMagenta: slot,
  brightCyan: slot,
  brightWhite: slot,
});

export type AnsiColors = typeof AnsiColors.Type;
export const ANSI_SLOTS = Struct.keys(AnsiColors.fields);
export type AnsiSlot = keyof AnsiColors;

const appearance = Schema.optionalKey(Schema.Struct({ ansi: AnsiColors })).pipe(
  Schema.catchDecoding(() => Effect.succeedNone),
);
export const ThemeTerminal = Schema.Struct({
  light: appearance,
  dark: appearance,
});
export type ThemeTerminal = typeof ThemeTerminal.Type;
