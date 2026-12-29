import { resolveTerminalPalette } from "@supaterm/client-runtime/terminal-palette";
import { ANSI_SLOTS, type AnsiColors, type AnsiSlot } from "@supaterm/contracts/terminalPalette";
import { foldSearchText } from "@supaterm/shared/path";
import type { ThemeColors } from "@supaterm/shared/themePalettes";
import { T, useGT } from "gt-react";
import { useRef } from "react";
import { ThemeColorPicker } from "./ThemeColorPicker";

export function TerminalPaletteFields({
  colors,
  ansi = {},
  onChange,
  query,
  showEmpty,
}: {
  colors: ThemeColors;
  ansi: AnsiColors | undefined;
  onChange: (ansi: AnsiColors) => void;
  query: string;
  showEmpty: boolean;
}) {
  const gt = useGT();
  const before = useRef<AnsiColors>({});
  const title = gt`Terminal ANSI colors`;
  const labels = {
    black: gt`Black`,
    red: gt`Red`,
    green: gt`Green`,
    yellow: gt`Yellow`,
    blue: gt`Blue`,
    magenta: gt`Magenta`,
    cyan: gt`Cyan`,
    white: gt`White`,
    brightBlack: gt`Bright black`,
    brightRed: gt`Bright red`,
    brightGreen: gt`Bright green`,
    brightYellow: gt`Bright yellow`,
    brightBlue: gt`Bright blue`,
    brightMagenta: gt`Bright magenta`,
    brightCyan: gt`Bright cyan`,
    brightWhite: gt`Bright white`,
  };
  const slots = ANSI_SLOTS.filter(
    (slot) => !query || foldSearchText(`${title} ${labels[slot]} ${slot}`).includes(query),
  );
  if (!slots.length)
    return showEmpty ? (
      <p className="text-xs text-muted-foreground">
        <T>No matches.</T>
      </p>
    ) : null;
  const palette = resolveTerminalPalette(colors, ansi);
  const reset = (slot: AnsiSlot) => {
    const next = { ...ansi };
    delete next[slot];
    onChange(next);
  };
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-medium text-foreground">{title}</h4>
      <div
        className="grid grid-cols-8 justify-items-center gap-y-3 rounded-lg p-3"
        style={{ backgroundColor: colors.terminalBackground }}
      >
        {slots.map((slot) => (
          <ThemeColorPicker
            key={slot}
            label={labels[slot]}
            value={palette[slot]}
            onChange={(color) => onChange({ ...ansi, [slot]: color })}
            onEditStart={() => {
              before.current = ansi;
            }}
            onEditCancel={() => onChange(before.current)}
            {...(ansi[slot] ? { onReset: () => reset(slot) } : {})}
          />
        ))}
      </div>
    </section>
  );
}
