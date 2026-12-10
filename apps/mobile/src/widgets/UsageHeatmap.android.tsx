import {
  Box,
  Button,
  Column,
  getMaterialColors,
  Row,
  Spacer,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  background,
  cornerRadius,
  fillMaxSize,
  fillMaxWidth,
  height,
  paddingAll,
  size,
} from "@expo/ui/jetpack-compose/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { UsageSpendingSnapshot } from "./usageSpendingSnapshot";

export function UsageHeatmap(
  props: Partial<UsageSpendingSnapshot>,
  environment: WidgetEnvironment,
) {
  "widget";
  // The widget runtime evaluates this function without the app's module scope.
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark"
      ? mode
      : environment.colorScheme === "dark"
        ? "dark"
        : "light";
  const palette = props.theme?.[appearance];
  const material = getMaterialColors({ scheme: appearance });
  const colors = {
    surface: palette?.background ?? material.surface,
    onSurface: palette?.foreground ?? material.onSurface,
    muted: palette?.secondary ?? material.onSurfaceVariant,
    heat: palette?.heat ?? [material.surfaceVariant],
  };
  const title = props.title ?? "Spending";
  const heatmap = props.heatmap;
  const noUsage = props.noUsage ?? "Open Supaterm to see spending";

  const pad = 14;
  const header = 36;
  const footer = props.asOf ? 16 : 0;
  const contentWidth = Math.max(0, (environment.width ?? 250) - pad * 2);
  const contentHeight = Math.max(0, (environment.height ?? 180) - pad * 2);
  const allWeeks = heatmap?.weeks ?? [];
  const pitch = Math.max(
    6,
    Math.min(
      24,
      Math.floor((contentHeight - header - footer) / 7),
      contentWidth / Math.max(1, allWeeks.length),
    ),
  );
  const weeks = allWeeks.slice(-Math.max(1, Math.floor(contentWidth / pitch)));
  const cell = pitch >= 14 ? pitch - 3 : pitch - 2;
  // Glance rows hold at most ten children, so weeks are grouped into nested rows.
  const groups = Array.from({ length: Math.ceil(weeks.length / 7) }, (_, index) =>
    weeks.slice(index * 7, index * 7 + 7),
  );

  return (
    // Android lacks widgetURL; one card Button routes taps to the app listener opening props.url.
    <Button
      colors={{ containerColor: colors.surface }}
      modifiers={[fillMaxSize()]}
      onClick={() => {}}
    >
      <Column modifiers={[fillMaxSize(), paddingAll(pad)]}>
        <Text color={colors.muted} maxLines={1} style={{ fontSize: 11 }}>
          {heatmap ? `${title} · ${heatmap.label}` : title}
        </Text>
        <Text
          color={colors.onSurface}
          maxLines={1}
          style={heatmap ? { fontSize: 16, fontWeight: "bold" } : { fontSize: 13 }}
        >
          {heatmap ? `${heatmap.total}  ${heatmap.average}` : noUsage}
        </Text>
        <Spacer modifiers={[height(6)]} />
        {heatmap ? (
          <Row modifiers={[fillMaxWidth(), height(pitch * 7)]}>
            {groups.map((group) => (
              <Row key={group[0]?.[0]?.day}>
                {group.map((week) => (
                  <Column key={week[0]?.day}>
                    {week.map(({ day, level }) => (
                      <Box key={day} modifiers={[size(pitch, pitch)]}>
                        {level >= 0 ? (
                          <Box
                            modifiers={[
                              size(cell, cell),
                              background(colors.heat[level] ?? colors.heat[0] ?? colors.muted),
                              cornerRadius(pitch >= 14 ? 3 : 2),
                            ]}
                          />
                        ) : null}
                      </Box>
                    ))}
                  </Column>
                ))}
              </Row>
            ))}
          </Row>
        ) : null}
        {footer > 0 ? (
          <Box contentAlignment="bottomStart" modifiers={[fillMaxSize()]}>
            <Text color={colors.muted} maxLines={1} style={{ fontSize: 10 }}>
              {props.asOf}
            </Text>
          </Box>
        ) : null}
      </Column>
    </Button>
  );
}

export default createWidget("UsageHeatmap", UsageHeatmap);
