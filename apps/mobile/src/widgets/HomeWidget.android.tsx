import { Box, Column, Row, Spacer, Text } from "@expo/ui/jetpack-compose";
import {
  background,
  cornerRadius,
  fillMaxSize,
  fillMaxWidth,
  height,
  paddingAll,
  size,
} from "@expo/ui/jetpack-compose/modifiers";
import type { WidgetEnvironment } from "expo-widgets";
import { registerWidget } from "./widgetLayout";
import { androidLayout, type AndroidLayout } from "./androidLayout";
import type { WidgetCatalog, WidgetSelection } from "./homeWidgetSnapshot";

function HomeWidget(
  props: Partial<WidgetCatalog>,
  host: WidgetEnvironment<WidgetSelection>,
  layout: AndroidLayout,
) {
  "widget";
  const key = host.configuration?.selection;
  const fallback = "Choose a widget";
  const item = key ? props.widgets?.[key] : undefined;
  const { colors, appearance } = layout;
  const now = Date.now();
  const dark = appearance === "dark";
  const tones: Record<string, string> = {
    primary: colors.onSurface,
    secondary: colors.muted,
    danger: colors.error,
    success: dark ? "#6ee7b7" : "#047857",
    accent: dark ? "#93c5fd" : "#1d4ed8",
    warning: dark ? "#fcd34d" : "#b45309",
  };
  const width = Math.max(50, (host.width ?? 260) - 28);
  let remaining = (host.height ?? 180) - 68;
  const rows = item?.rows.slice(0, 7).filter((row) => {
    remaining -= row.some((v) => v.fill !== undefined)
      ? 47
      : row.some((v) => v.detail)
        ? 39
        : row.some((v) => v.style === "metric")
          ? 32
          : 22;
    return remaining >= 0;
  });
  return layout.card(
    item?.url ?? props.url,
    <Column modifiers={[fillMaxSize(), paddingAll(12)]}>
      <Text color={colors.onSurface} maxLines={1} style={{ fontSize: 15, fontWeight: "bold" }}>
        {item?.title ?? "Supaterm"}
      </Text>
      {!item ? (
        <Text color={colors.muted} maxLines={3} style={{ fontSize: 13 }}>
          {(key ? props.missing : props.empty) ?? fallback}
        </Text>
      ) : null}
      {rows?.map((row) => {
        const cellWidth = Math.floor(width / row.length) - 4;
        return (
          <Row key={row[0]?.key} modifiers={[fillMaxWidth()]}>
            {row.map((value) => {
              const expired = value.expiresAt !== undefined && value.expiresAt <= now;
              const color = tones[value.tone ?? "primary"] ?? colors.onSurface;
              const detail = expired ? props.refresh : value.detail;
              return (
                <Column
                  key={value.key}
                  modifiers={[
                    size(
                      cellWidth + 4,
                      value.fill !== undefined
                        ? 47
                        : detail
                          ? 39
                          : value.style === "metric"
                            ? 32
                            : 22,
                    ),
                  ]}
                >
                  <Spacer modifiers={[height(3)]} />
                  <Text
                    color={color}
                    maxLines={1}
                    style={{
                      fontSize: value.style === "metric" ? 21 : value.style === "caption" ? 11 : 13,
                      fontWeight:
                        value.style === "title" || value.style === "metric" ? "bold" : "normal",
                    }}
                  >
                    {value.text}
                  </Text>
                  {detail ? (
                    <Text color={colors.muted} maxLines={1} style={{ fontSize: 11 }}>
                      {detail}
                    </Text>
                  ) : null}
                  {!expired && value.fill !== undefined ? (
                    <Box
                      modifiers={[size(cellWidth, 4), background(colors.track), cornerRadius(4)]}
                    >
                      {layout.fill(cellWidth * value.fill, 4, color)}
                    </Box>
                  ) : null}
                </Column>
              );
            })}
          </Row>
        );
      })}
      {item ? (
        <Text color={colors.muted} maxLines={1} style={{ fontSize: 10 }}>
          {item.updated}
        </Text>
      ) : null}
    </Column>,
  );
}
export default registerWidget("HomeWidget", androidLayout, HomeWidget);
