import { HStack, Link, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  lineLimit,
  minimumScaleFactor,
  privacySensitive,
} from "@expo/ui/swift-ui/modifiers";
import type { WidgetEnvironment } from "expo-widgets";
import { registerWidget } from "./widgetLayout";
import { appleLayout, type AppleLayout } from "./appleLayout";

import type { AgentActivitySnapshot } from "./agentActivitySnapshot";

function AgentActivity(
  props: Partial<AgentActivitySnapshot>,
  widgetEnvironment: WidgetEnvironment & { showsContainerBackground?: boolean },
  layout: AppleLayout,
) {
  "widget";
  const family = widgetEnvironment.widgetFamily ?? "systemMedium";
  const { primary, secondary } = layout;
  const tints: Record<string, string> = {
    approval: "orange",
    user_input: "indigo",
    failed: "red",
    completed: "green",
  };
  const rows = props.rows ?? [];
  const small = family === "systemSmall" || family === "accessoryRectangular";
  const limit = family === "systemLarge" || family === "systemExtraLarge" ? 5 : 3;
  const first = rows[0];
  const container = layout.container(first?.url ?? props.url ?? "supaterm://", "always");
  const line = (value: string, size: number, color: string, weight?: "semibold" | "bold") => (
    <Text
      modifiers={[
        font({ size, ...(weight && { weight }) }),
        foregroundStyle(color),
        lineLimit(1),
        minimumScaleFactor(0.75),
      ]}
    >
      {value}
    </Text>
  );
  const header = (
    <HStack spacing={6}>
      {line(props.title ?? "", 13, primary, "semibold")}
      {props.detail ? line(props.detail, 11, secondary) : null}
      <Spacer />
    </HStack>
  );
  if (small) {
    return (
      <VStack alignment="leading" spacing={4} modifiers={container}>
        {header}
        {first ? (
          <VStack alignment="leading" spacing={4} modifiers={[privacySensitive()]}>
            {line(first.thread, 15, primary, "semibold")}
            {line(first.label, 12, tints[first.status] ?? secondary, "semibold")}
          </VStack>
        ) : null}
        <Spacer />
      </VStack>
    );
  }
  return (
    <VStack alignment="leading" spacing={7} modifiers={container}>
      {header}
      {rows.slice(0, limit).map((row) => (
        <Link key={row.id} destination={row.url}>
          <HStack spacing={7} modifiers={[privacySensitive()]}>
            {line(row.thread, 13, primary, "semibold")}
            {line(row.project, 11, secondary)}
            <Spacer />
            {line(row.label, 11, tints[row.status] ?? secondary, "semibold")}
          </HStack>
        </Link>
      ))}
      <Spacer />
    </VStack>
  );
}

export default registerWidget("AgentActivity", appleLayout, AgentActivity);
