import { HStack, RoundedRectangle, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  accessibilityLabel,
  containerBackground,
  environment,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  opacity,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { UsageSpendingSnapshot } from "./usageSpendingSnapshot";

function UsageHeatmap(
  props: Partial<UsageSpendingSnapshot>,
  widgetEnvironment: WidgetEnvironment & { showsContainerBackground?: boolean },
) {
  "widget";
  // The extension evaluates this function without the app's module scope.
  const family = widgetEnvironment.widgetFamily ?? "systemMedium";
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
    !monochrome && widgetEnvironment.showsContainerBackground !== false
      ? props.theme?.[appearance]
      : undefined;
  const primary = palette?.foreground ?? "primary";
  const secondary = palette?.secondary ?? "secondary";
  const heatAlpha = [0.08, 0.25, 0.45, 0.7, 0.95];
  const title = props.title ?? "Spending";
  const heatmap = props.heatmap;
  const small = family === "systemSmall";
  const large = family === "systemLarge" || family === "systemExtraLarge";
  const cell = large ? 18 : small ? 10 : 11;
  const gap = large ? 3 : 2;
  const weeks = heatmap ? heatmap.weeks.slice(small ? -9 : 0) : [];
  const firstWeek = heatmap ? heatmap.weeks.length - weeks.length : 0;
  const container = [
    ...(props.url ? [widgetURL(props.url)] : []),
    ...(palette ? [environment("colorScheme", appearance)] : []),
    containerBackground(
      palette?.background ?? { type: "hierarchical", style: "quinary" },
      "widget",
    ),
  ];
  const text = (
    value: string,
    textStyle: "caption" | "caption2" | "headline" | "title",
    color: string,
    weight?: "semibold" | "bold",
  ) => (
    <Text
      modifiers={[
        font({ textStyle, ...(weight && { weight }) }),
        ...(weight ? [monospacedDigit()] : []),
        foregroundStyle(color),
        lineLimit(1),
        minimumScaleFactor(0.7),
      ]}
    >
      {value}
    </Text>
  );

  if (!heatmap) {
    return (
      <VStack alignment="leading" spacing={4} modifiers={container}>
        {text(title, "caption", secondary)}
        {text(props.noUsage ?? "Open Supaterm to see spending", "caption", primary)}
        <Spacer />
      </VStack>
    );
  }

  const months = heatmap.months
    .map((month, index) => ({
      label: month.label,
      week: month.week - firstWeek,
      end: (heatmap.months[index + 1]?.week ?? heatmap.weeks.length) - firstWeek,
    }))
    .filter((month) => month.week >= 0);
  const monthRow = (
    <HStack spacing={0}>
      {months[0] && months[0].week > 0 ? (
        <Spacer modifiers={[frame({ width: months[0].week * (cell + gap) })]} />
      ) : null}
      {months.map((month) => (
        <Text
          key={`${month.week}`}
          modifiers={[
            font({ size: large ? 11 : 9 }),
            foregroundStyle(secondary),
            lineLimit(1),
            frame({ width: (month.end - month.week) * (cell + gap), alignment: "leading" }),
          ]}
        >
          {month.end - month.week >= 2 ? month.label : ""}
        </Text>
      ))}
    </HStack>
  );
  const grid = (
    <HStack
      alignment="top"
      spacing={gap}
      modifiers={[
        accessibilityElement("ignore"),
        accessibilityLabel(`${title}, ${heatmap.label}, ${heatmap.total}. ${heatmap.peak}`),
      ]}
    >
      {weeks.map((week) => (
        <VStack key={week[0]?.day} spacing={gap}>
          {week.map(({ day, level }) => (
            <RoundedRectangle
              key={day}
              cornerRadius={large ? 3 : 2}
              modifiers={[
                frame({ width: cell, height: cell }),
                foregroundStyle(level >= 0 ? (palette?.heat?.[level] ?? primary) : primary),
                ...(level < 0 ? [opacity(0)] : palette ? [] : [opacity(heatAlpha[level] ?? 1)]),
              ]}
            />
          ))}
        </VStack>
      ))}
    </HStack>
  );

  if (small) {
    return (
      <VStack alignment="leading" spacing={6} modifiers={container}>
        <HStack spacing={4}>
          {text(title, "caption", secondary)}
          <Spacer />
          {text(heatmap.total, "caption", primary, "semibold")}
        </HStack>
        <Spacer />
        {grid}
      </VStack>
    );
  }

  if (!large) {
    return (
      <HStack alignment="center" spacing={14} modifiers={container}>
        <VStack
          alignment="leading"
          spacing={2}
          modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" })]}
        >
          {text(`${title} · ${heatmap.label}`, "caption2", secondary)}
          {text(heatmap.total, "title", primary, "bold")}
          {text(heatmap.average, "caption2", secondary)}
          {heatmap.peak ? text(heatmap.peak, "caption2", secondary) : null}
          <Spacer />
          {props.asOf ? text(props.asOf, "caption2", secondary) : null}
        </VStack>
        <VStack alignment="leading" spacing={3}>
          {monthRow}
          {grid}
        </VStack>
      </HStack>
    );
  }

  return (
    <VStack alignment="leading" spacing={10} modifiers={container}>
      <VStack alignment="leading" spacing={2}>
        {text(`${title} · ${heatmap.label}`, "caption", secondary)}
        {text(heatmap.total, "title", primary, "bold")}
        {text(
          heatmap.peak ? `${heatmap.average} · ${heatmap.peak}` : heatmap.average,
          "caption",
          secondary,
        )}
      </VStack>
      <Spacer />
      <VStack alignment="leading" spacing={4} modifiers={[frame({ maxWidth: Infinity })]}>
        {monthRow}
        {grid}
      </VStack>
      <Spacer />
      {props.asOf ? text(props.asOf, "caption2", secondary) : null}
    </VStack>
  );
}

export default createWidget("UsageHeatmap", UsageHeatmap);
