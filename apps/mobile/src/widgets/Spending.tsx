import { Circle, HStack, RoundedRectangle, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  accessibilityHidden,
  accessibilityLabel,
  containerBackground,
  environment,
  fixedSize,
  font,
  foregroundStyle,
  frame,
  layoutPriority,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  opacity,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { UsageSpendingSnapshot } from "./usageSpendingSnapshot";

type SpendingConfiguration = { period?: "today" | "week" | "month" };

function Spending(
  props: Partial<UsageSpendingSnapshot>,
  widgetEnvironment: WidgetEnvironment<SpendingConfiguration> & {
    showsContainerBackground?: boolean;
  },
) {
  "widget";
  // The extension evaluates this function without the app's module scope.
  const family = widgetEnvironment.widgetFamily ?? "systemSmall";
  const now = Math.max(widgetEnvironment.date?.getTime() ?? 0, Date.now());
  const accessory = family.startsWith("accessory");
  const monochrome =
    widgetEnvironment.widgetRenderingMode !== "fullColor" || widgetEnvironment.isLuminanceReduced;
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark"
      ? mode
      : widgetEnvironment.colorScheme === "dark"
        ? "dark"
        : "light";
  // StandBy can remove the card even in full color; text must then follow the host.
  const palette =
    !accessory && !monochrome && widgetEnvironment.showsContainerBackground !== false
      ? props.theme?.[appearance]
      : undefined;
  const primary = palette?.foreground ?? "primary";
  const secondary = palette?.secondary ?? "secondary";
  const title = props.title ?? "Spending";
  const period = props.periods?.[widgetEnvironment.configuration?.period ?? "today"];
  const stale = now >= (props.expiresAt ?? 0);
  const notice = period
    ? (props.refresh ?? "Open Supaterm to refresh")
    : (props.noUsage ?? "Open Supaterm to see spending");
  const shown = stale ? undefined : period;
  const container = [
    ...(props.url ? [widgetURL(props.url)] : []),
    ...(palette ? [environment("colorScheme", appearance)] : []),
    ...(accessory
      ? []
      : [
          containerBackground(
            palette?.background ?? { type: "hierarchical", style: "quinary" },
            "widget",
          ),
        ]),
  ];

  if (family === "accessoryInline") {
    return <Text modifiers={container}>{shown ? shown.inline : notice}</Text>;
  }

  const caption = (value: string, weight?: "semibold") => (
    <Text
      modifiers={[
        font({ textStyle: "caption", ...(weight && { weight }) }),
        foregroundStyle(weight ? primary : secondary),
        lineLimit(1),
      ]}
    >
      {value}
    </Text>
  );
  const totalText = (textStyle: "headline" | "title" | "largeTitle") => (
    <Text
      modifiers={[
        font({ textStyle, weight: "bold" }),
        monospacedDigit(),
        foregroundStyle(primary),
        lineLimit(1),
        minimumScaleFactor(0.5),
      ]}
    >
      {shown?.total}
    </Text>
  );
  const comparison = (lines: number) =>
    shown?.comparison ? (
      <Text
        modifiers={[
          font({ textStyle: "caption2" }),
          foregroundStyle(secondary),
          lineLimit(lines),
          fixedSize({ horizontal: false, vertical: true }),
        ]}
      >
        {shown.comparison}
      </Text>
    ) : null;
  const header = (textStyle: "headline" | "title" | "largeTitle", lines: number) => (
    <VStack
      alignment="leading"
      spacing={2}
      modifiers={[
        accessibilityElement("ignore"),
        accessibilityLabel(
          shown
            ? `${title}, ${shown.label}, ${shown.total}. ${shown.comparison}`
            : `${title}. ${notice}`,
        ),
      ]}
    >
      {caption(shown ? `${title} · ${shown.label}` : title)}
      {shown ? totalText(textStyle) : null}
      {shown ? (
        comparison(lines)
      ) : (
        <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(primary), lineLimit(3)]}>
          {notice}
        </Text>
      )}
    </VStack>
  );

  if (family === "accessoryRectangular") {
    return (
      <VStack alignment="leading" spacing={1} modifiers={container}>
        {header("headline", 1)}
      </VStack>
    );
  }

  const bars = (height: number) =>
    shown ? (
      <HStack
        alignment="bottom"
        spacing={shown.bars.length > 10 ? 2 : 4}
        modifiers={[
          frame({ maxWidth: Infinity, minHeight: height, maxHeight: height, alignment: "bottom" }),
          accessibilityHidden(true),
        ]}
      >
        {shown.bars.map(({ day, value }, index) => {
          const today = index === shown.bars.length - 1;
          return (
            <RoundedRectangle
              key={day}
              cornerRadius={2}
              modifiers={[
                frame({
                  maxWidth: Infinity,
                  minHeight: Math.max(2, value * height),
                  maxHeight: Math.max(2, value * height),
                }),
                foregroundStyle(today ? primary : (palette?.heat?.[2] ?? primary)),
                ...(today || palette ? [] : [opacity(0.35)]),
              ]}
            />
          );
        })}
      </HStack>
    ) : null;

  const providers = (limit: number) =>
    (shown?.providers ?? []).slice(0, limit).map((provider) => (
      <HStack key={provider.name} spacing={6} modifiers={[accessibilityElement("combine")]}>
        <Circle
          modifiers={[
            frame({ width: 7, height: 7 }),
            foregroundStyle(monochrome ? primary : (provider.colors?.[appearance] ?? primary)),
          ]}
        />
        <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(primary), lineLimit(1)]}>
          {provider.name}
        </Text>
        <Spacer />
        <Text
          modifiers={[
            font({ textStyle: "caption", weight: "semibold" }),
            monospacedDigit(),
            foregroundStyle(primary),
            lineLimit(1),
            layoutPriority(1),
          ]}
        >
          {provider.cost}
        </Text>
      </HStack>
    ));

  const footer = props.asOf ? (
    <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}>
      {props.asOf}
    </Text>
  ) : null;

  if (family === "systemSmall") {
    return (
      <VStack alignment="leading" spacing={4} modifiers={container}>
        {header("title", 2)}
        <Spacer />
        {bars(28)}
      </VStack>
    );
  }

  if (family === "systemMedium") {
    return (
      <HStack alignment="top" spacing={16} modifiers={container}>
        <VStack
          alignment="leading"
          spacing={4}
          modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" })]}
        >
          {header("title", 3)}
          <Spacer />
          {footer}
        </VStack>
        <VStack
          alignment="leading"
          spacing={6}
          modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" })]}
        >
          {bars(40)}
          {providers(3)}
        </VStack>
      </HStack>
    );
  }

  return (
    <VStack alignment="leading" spacing={10} modifiers={container}>
      {header("largeTitle", 2)}
      {bars(family === "systemExtraLarge" ? 140 : 110)}
      <VStack alignment="leading" spacing={6}>
        {providers(5)}
      </VStack>
      <Spacer />
      {footer}
    </VStack>
  );
}

export default createWidget("Spending", Spending);
