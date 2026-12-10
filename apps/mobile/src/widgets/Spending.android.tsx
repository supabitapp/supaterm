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
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { UsageSpendingSnapshot } from "./usageSpendingSnapshot";

export function Spending(props: Partial<UsageSpendingSnapshot>, environment: WidgetEnvironment) {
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
    bar: palette?.heat?.[2] ?? material.surfaceVariant,
  };
  const title = props.title ?? "Spending";
  const today = props.periods?.today;
  const stale = Date.now() >= (props.expiresAt ?? 0);
  const shown = stale ? undefined : today;
  const notice = today
    ? (props.refresh ?? "Open Supaterm to refresh")
    : (props.noUsage ?? "Open Supaterm to see spending");

  const pad = 14;
  const contentWidth = Math.max(0, (environment.width ?? 250) - pad * 2);
  const contentHeight = Math.max(0, (environment.height ?? 180) - pad * 2);
  const footer = props.asOf ? 16 : 0;
  const summary = shown
    ? [props.periods?.week?.inline, props.periods?.month?.inline].filter(Boolean).join(" · ")
    : "";
  const textHeight = 16 + 32 + (shown?.comparison ? 16 : 0) + (summary ? 16 : 0);
  const providerRows = Math.max(
    0,
    Math.min(
      shown?.providers.length ?? 0,
      3,
      Math.floor((contentHeight - textHeight - footer - 32) / 18),
    ),
  );
  const barHeight = Math.max(
    0,
    Math.min(64, contentHeight - textHeight - footer - providerRows * 18 - 8),
  );
  const bars = shown?.bars ?? [];
  const pitch = bars.length > 0 ? contentWidth / bars.length : 0;
  const gap = pitch > 12 ? 4 : 2;

  return (
    // Android lacks widgetURL; one card Button routes taps to the app listener opening props.url.
    <Button
      colors={{ containerColor: colors.surface }}
      modifiers={[fillMaxSize()]}
      onClick={() => {}}
    >
      <Column modifiers={[fillMaxSize(), paddingAll(pad)]}>
        <Text color={colors.muted} maxLines={1} style={{ fontSize: 11 }}>
          {shown ? `${title} · ${shown.label}` : title}
        </Text>
        {shown ? (
          <Text color={colors.onSurface} maxLines={1} style={{ fontSize: 26, fontWeight: "bold" }}>
            {shown.total}
          </Text>
        ) : (
          <Text color={colors.onSurface} maxLines={2} style={{ fontSize: 13 }}>
            {notice}
          </Text>
        )}
        {shown?.comparison ? (
          <Text color={colors.muted} maxLines={1} style={{ fontSize: 11 }}>
            {shown.comparison}
          </Text>
        ) : null}
        {summary ? (
          <Text color={colors.muted} maxLines={1} style={{ fontSize: 11 }}>
            {summary}
          </Text>
        ) : null}
        <Spacer modifiers={[height(8)]} />
        {barHeight >= 12 && bars.length > 0 ? (
          <Row verticalAlignment="bottom" modifiers={[size(contentWidth, barHeight)]}>
            {bars.map(({ day, value }, index) => (
              <Box key={day} contentAlignment="bottomStart" modifiers={[size(pitch, barHeight)]}>
                <Box
                  modifiers={[
                    size(Math.max(1, pitch - gap), Math.max(2, value * barHeight)),
                    background(index === bars.length - 1 ? colors.onSurface : colors.bar),
                    cornerRadius(2),
                  ]}
                />
              </Box>
            ))}
          </Row>
        ) : null}
        {providerRows > 0 ? (
          <Column modifiers={[fillMaxWidth()]}>
            {(shown?.providers ?? []).slice(0, providerRows).map((provider) => (
              <Row
                key={provider.name}
                verticalAlignment="center"
                modifiers={[fillMaxWidth(), height(18)]}
              >
                <Box
                  modifiers={[
                    size(7, 7),
                    background(provider.colors?.[appearance] ?? colors.onSurface),
                    cornerRadius(4),
                  ]}
                />
                <Spacer modifiers={[width(6)]} />
                <Text
                  color={colors.onSurface}
                  maxLines={1}
                  style={{ fontSize: 11 }}
                  modifiers={[width(Math.max(0, contentWidth - 13 - 72))]}
                >
                  {provider.name}
                </Text>
                <Box contentAlignment="centerEnd" modifiers={[width(72)]}>
                  <Text
                    color={colors.onSurface}
                    maxLines={1}
                    style={{ fontSize: 11, fontWeight: "bold" }}
                  >
                    {provider.cost}
                  </Text>
                </Box>
              </Row>
            ))}
          </Column>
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

export default createWidget("Spending", Spending);
