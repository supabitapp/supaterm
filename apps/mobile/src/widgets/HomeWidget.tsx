import { HStack, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  privacySensitive,
} from "@expo/ui/swift-ui/modifiers";
import type { WidgetEnvironment } from "expo-widgets";
import { registerWidget } from "./widgetLayout";
import { appleLayout, type AppleLayout } from "./appleLayout";
import type { WidgetCatalog, WidgetSelection, WidgetCell } from "./homeWidgetSnapshot";

function HomeWidget(
  props: Partial<WidgetCatalog>,
  host: WidgetEnvironment<WidgetSelection>,
  layout: AppleLayout,
) {
  "widget";
  const key = host.configuration?.selection;
  const fallback = "Choose a widget";
  const item = key ? props.widgets?.[key] : undefined;
  const small = host.widgetFamily === "systemSmall";
  const large = host.widgetFamily === "systemLarge" || host.widgetFamily === "systemExtraLarge";
  const { primary, secondary, monochrome, now } = layout;
  const tones: Record<string, string> = {
    primary,
    secondary,
    accent: "blue",
    danger: "red",
    success: "green",
    warning: "orange",
  };
  const line = (text: string, size: number, color: string, bold = false) => (
    <Text
      modifiers={[
        font({ size, ...(bold ? { weight: "semibold" as const } : {}) }),
        foregroundStyle(color),
        lineLimit(1),
        minimumScaleFactor(0.75),
      ]}
    >
      {text}
    </Text>
  );
  if (!item)
    return (
      <VStack alignment="leading" spacing={6} modifiers={layout.container(props.url)}>
        {line("Supaterm", 14, primary, true)}
        <Text modifiers={[font({ size: 13 }), foregroundStyle(secondary), lineLimit(4)]}>
          {(key && key !== "choose" ? props.missing : props.choose) ?? fallback}
        </Text>
      </VStack>
    );
  const cell = (value: WidgetCell) => {
    const expired = value.expiresAt !== undefined && value.expiresAt <= now;
    const color = monochrome ? primary : (tones[value.tone ?? "primary"] ?? primary);
    const secondaryText = expired ? props.refresh : value.detail;
    return (
      <VStack
        key={value.key}
        alignment="leading"
        spacing={3}
        modifiers={[frame({ maxWidth: Infinity, alignment: "leading" })]}
      >
        {line(
          value.text,
          value.style === "metric" ? 22 : value.style === "caption" ? 11 : 13,
          color,
          value.style === "metric" || value.style === "title",
        )}
        {secondaryText ? line(secondaryText, 11, secondary, true) : null}
        {!expired && value.fill !== undefined ? layout.gauge(value.fill, color) : null}
      </VStack>
    );
  };
  let remaining = large ? 246 : small ? 82 : 90;
  const rows = item.rows.filter((row) => {
    remaining -= row.some((v) => v.fill !== undefined)
      ? 49
      : row.some((v) => v.detail)
        ? 39
        : row.some((v) => v.style === "metric")
          ? 34
          : 22;
    return remaining >= 0;
  });
  return (
    <VStack
      alignment="leading"
      spacing={5}
      modifiers={[...layout.container(item.url), privacySensitive()]}
    >
      {line(item.title, 15, primary, true)}
      {rows.map((row) => (
        <HStack key={row[0]?.key} spacing={6}>
          {row.map(cell)}
        </HStack>
      ))}
      <Spacer />
      {line(item.updated, 10, secondary)}
    </VStack>
  );
}
export default registerWidget("HomeWidget", appleLayout, HomeWidget);
