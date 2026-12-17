import { Button, Box, getMaterialColors } from "@expo/ui/jetpack-compose";
import { background, cornerRadius, fillMaxSize, size } from "@expo/ui/jetpack-compose/modifiers";
import type { WidgetEnvironment } from "expo-widgets";
import type { WidgetTheme } from "./widgetTheme";

export function androidLayout(
  props: { theme?: WidgetTheme },
  host: WidgetEnvironment<object | undefined>,
) {
  "widget";
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark" ? mode : host.colorScheme === "dark" ? "dark" : "light";
  const palette = props.theme?.[appearance];
  const material = getMaterialColors({ scheme: appearance });
  const colors = {
    surface: palette?.background ?? material.surface,
    onSurface: palette?.foreground ?? material.onSurface,
    muted: palette?.secondary ?? material.onSurfaceVariant,
    track: palette?.track ?? material.surfaceVariant,
    error: palette?.danger ?? material.error,
    bar: palette?.heat?.[2] ?? material.surfaceVariant,
    heat: palette?.heat ?? [material.surfaceVariant],
  };
  return {
    appearance,
    colors,
    card: (url: string | undefined, children: React.JSX.Element) => (
      <Button
        {...{ url: url ?? "supaterm://" }}
        colors={{ containerColor: colors.surface }}
        modifiers={[fillMaxSize()]}
        onClick={() => {}}
      >
        {children}
      </Button>
    ),
    fill: (width: number, height: number, color: string, full = false) =>
      full || width > 0 ? (
        <Box
          modifiers={[
            full ? fillMaxSize() : size(width, height),
            background(color),
            cornerRadius(6),
          ]}
        />
      ) : null,
  };
}

export type AndroidLayout = ReturnType<typeof androidLayout>;
