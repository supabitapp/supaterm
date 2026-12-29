import {
  Box,
  Button,
  Column,
  getMaterialColors,
  Image,
  Spacer,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxSize,
  fillMaxWidth,
  height,
  padding,
  paddingAll,
  size,
} from "@expo/ui/jetpack-compose/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { AgentActivitySnapshot } from "./agentActivitySnapshot";

export function AgentActivity(
  props: Partial<AgentActivitySnapshot>,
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
  const surface = palette?.background ?? material.surface;
  const onSurface = palette?.foreground ?? material.onSurface;
  const muted = palette?.secondary ?? material.onSurfaceVariant;
  const tints: Record<string, string | undefined> = {
    approval: palette?.warning,
    user_input: palette?.question,
    failed: palette?.danger,
    completed: palette?.success,
  };
  const now = Date.now();
  const stale = now >= (props.checkedAt ?? 0) + 600_000;
  const rows = (props.rows ?? []).flatMap((row) =>
    (row.status === "completed" || row.status === "failed") && row.at + 900_000 <= now
      ? []
      : [
          stale && (row.status === "working" || row.status === "starting")
            ? { ...row, status: "stale" as const, label: props.stale ?? row.label }
            : row,
        ],
  );
  const headline = (props.headlines ?? []).filter(({ from }) => from <= now).pop();
  const limit = Math.max(1, Math.min(5, Math.floor(((environment.height ?? 180) - 56) / 22)));
  return (
    // Android lacks widgetURL; one card Button routes taps to the app listener opening the top row.
    <Button colors={{ containerColor: surface }} modifiers={[fillMaxSize()]} onClick={() => {}}>
      <Column modifiers={[fillMaxSize(), paddingAll(14)]}>
        <Text color={onSurface} maxLines={1} style={{ fontSize: 13, fontWeight: "bold" }}>
          {headline?.title ?? ""}
        </Text>
        {headline?.detail ? (
          <Text color={muted} maxLines={1} style={{ fontSize: 11 }}>
            {headline.detail}
          </Text>
        ) : null}
        <Spacer modifiers={[height(6)]} />
        {rows.slice(0, limit).map((row) => (
          <Box key={row.id} contentAlignment="centerEnd" modifiers={[fillMaxWidth(), height(22)]}>
            <Text
              color={onSurface}
              maxLines={1}
              modifiers={[fillMaxWidth(), padding(0, 0, 22, 0)]}
              style={{ fontSize: 13 }}
            >
              {row.project ? `${row.thread} · ${row.project}` : row.thread}
            </Text>
            <Image
              source={{
                uri: `supaterm_widget_status_${row.status === "starting" ? "working" : row.status}`,
              }}
              tint={tints[row.status] ?? muted}
              contentDescription={row.label}
              modifiers={[size(16, 16)]}
            />
          </Box>
        ))}
      </Column>
    </Button>
  );
}

export default createWidget("AgentActivity", AgentActivity);
