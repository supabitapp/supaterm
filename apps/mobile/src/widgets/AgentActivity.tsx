import { HStack, Image, Link, Link, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  accessibilityLabel,
  containerBackground,
  environment,
  buttonStyle,
  font,
  foregroundStyle,
  lineLimit,
  minimumScaleFactor,
  privacySensitive,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { AgentActivityEntry } from "./agentActivitySnapshot";
export interface AgentActivityRowProps {
  readonly environmentId: string;
  readonly threadId: string;
  readonly projectTitle: string;
  readonly threadTitle: string;
  readonly modelTitle: string;
  readonly phase: AgentActivityPhase;
  readonly status: string;
  readonly updatedAt: string;
  readonly deepLink: string;
}

function AgentActivity(
  props: Partial<AgentActivityEntry>,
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
  const palette =
    !monochrome && widgetEnvironment.showsContainerBackground !== false
      ? props.theme?.[appearance]
      : undefined;
  const primary = palette?.foreground ?? "primary";
  const secondary = palette?.secondary ?? "secondary";
  // Without its card, the widget sits on the host's background instead of the app theme's.
  const host = widgetEnvironment.colorScheme === "dark" ? "dark" : "light";
  const colors = palette ?? props.theme?.[host];
  const tints: Record<string, string | undefined> = {
    approval: colors?.warning,
    user_input: colors?.question,
    failed: colors?.danger,
    completed: colors?.success,
  };
  const tint = (status: string) => (monochrome ? primary : (tints[status] ?? secondary));
  const icons = {
    approval: "exclamationmark.shield",
    user_input: "questionmark.circle",
    failed: "exclamationmark.circle",
    completed: "checkmark.circle",
    starting: "circle.dashed",
    working: "circle.dashed",
    stale: "icloud.slash",
  } as const;
  const rows = props.rows ?? [];
  const small = family === "systemSmall" || family === "accessoryRectangular";
  const limit = family === "systemLarge" || family === "systemExtraLarge" ? 5 : 3;
  const first = rows[0];
  const container = [
    widgetURL(first?.url ?? props.url ?? "supaterm://"),
    ...(palette ? [environment("colorScheme", appearance)] : []),
    containerBackground(
      palette?.background ?? { type: "hierarchical", style: "quinary" },
      "widget",
    ),
  ];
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
  const statusIcon = (status: keyof typeof icons, label?: string) => (
    <Image
      systemName={icons[status]}
      size={13}
      color={tint(status)}
      modifiers={[label === undefined ? accessibilityHidden() : accessibilityLabel(label)]}
    />
  );

  // widgetURL covers the whole card, so each row links to its own thread.
  const renderCompactRow = (row: AgentActivityRowProps) => {
    const destination = rowDeepLink(row);
    return destination ? (
      <Link destination={destination} modifiers={[buttonStyle("plain")]}>
        {renderCompactRowContent(row)}
      </Link>
    ) : (
      renderCompactRowContent(row)
    );
  };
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
            <HStack spacing={4}>
              {statusIcon(first.status)}
              {line(first.label, 12, tint(first.status), "semibold")}
            </HStack>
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
            {statusIcon(row.status, row.label)}
          </HStack>
        </Link>
      ))}
      <Spacer />
    </VStack>
  );
}

export default createWidget("AgentActivity", AgentActivity);
