import { ProgressView } from "@expo/ui/swift-ui";
import {
  containerBackground,
  environment,
  frame,
  progressViewStyle,
  tint,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import type { WidgetEnvironment } from "expo-widgets";
import type { WidgetTheme } from "./widgetTheme";

export function appleLayout(
  props: { theme?: WidgetTheme },
  host: WidgetEnvironment<object | undefined> & { showsContainerBackground?: boolean },
) {
  "widget";
  const monochrome = host.widgetRenderingMode !== "fullColor" || host.isLuminanceReduced;
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark" ? mode : host.colorScheme === "dark" ? "dark" : "light";
  const accessory = host.widgetFamily?.startsWith("accessory");
  const palette =
    !accessory && !monochrome && host.showsContainerBackground !== false
      ? props.theme?.[appearance]
      : undefined;
  const primary = palette?.foreground ?? "primary";
  const secondary = palette?.secondary ?? "secondary";
  return {
    appearance,
    palette,
    primary,
    secondary,
    monochrome,
    now: Math.max(host.date?.getTime() ?? 0, Date.now()),
    container: (url?: string, background: "always" | "theme" | "standard" = "standard") => [
      ...(url ? [widgetURL(url)] : []),
      ...(palette ? [environment("colorScheme", appearance)] : []),
      ...((background === "standard" && accessory) || (background === "theme" && !palette)
        ? []
        : [
            containerBackground(
              palette?.background ?? { type: "hierarchical", style: "quinary" },
              "widget",
            ),
          ]),
    ],
    gauge: (value: number, color: string) => (
      <ProgressView
        value={value}
        modifiers={[
          progressViewStyle("linear"),
          frame({ height: 4 }),
          ...(monochrome ? [] : [tint(color)]),
        ]}
      />
    ),
  };
}

export type AppleLayout = ReturnType<typeof appleLayout>;
