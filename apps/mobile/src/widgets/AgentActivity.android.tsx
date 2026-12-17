import { Column, Row, Spacer, Text } from "@expo/ui/jetpack-compose";
import {
  fillMaxSize,
  fillMaxWidth,
  height,
  paddingAll,
  weight,
} from "@expo/ui/jetpack-compose/modifiers";
import type { WidgetEnvironment } from "expo-widgets";
import { registerWidget } from "./widgetLayout";
import { androidLayout, type AndroidLayout } from "./androidLayout";

import type { AgentActivitySnapshot } from "./agentActivitySnapshot";

export function AgentActivity(
  props: Partial<AgentActivitySnapshot>,
  environment: WidgetEnvironment,
  layout: AndroidLayout,
) {
  "widget";
  const { appearance, colors } = layout;
  const { onSurface, muted } = colors;
  const tints: Record<string, string> = {
    approval: appearance === "dark" ? "#fcd34d" : "#b45309",
    user_input: appearance === "dark" ? "#a5b4fc" : "#4f46e5",
    failed: appearance === "dark" ? "#fca5a5" : "#dc2626",
    completed: appearance === "dark" ? "#6ee7b7" : "#047857",
  };
  const stale = Date.now() > (props.checkedAt ?? 0) + 600_000;
  const rows = (props.rows ?? []).flatMap((row) =>
    (row.status === "completed" || row.status === "failed") && row.at + 900_000 < Date.now()
      ? []
      : [
          stale && (row.status === "working" || row.status === "starting")
            ? { ...row, label: props.stale ?? row.label }
            : row,
        ],
  );
  const limit = Math.max(1, Math.min(5, Math.floor(((environment.height ?? 180) - 56) / 22)));
  return layout.card(
    rows[0]?.url ?? props.url,
    <Column modifiers={[fillMaxSize(), paddingAll(14)]}>
      <Text color={onSurface} maxLines={1} style={{ fontSize: 13, fontWeight: "bold" }}>
        {props.title ?? ""}
      </Text>
      {props.detail ? (
        <Text color={muted} maxLines={1} style={{ fontSize: 11 }}>
          {props.detail}
        </Text>
      ) : null}
      <Spacer modifiers={[height(6)]} />
      {rows.slice(0, limit).map((row) => (
        <Row key={row.id} modifiers={[fillMaxWidth(), height(22)]}>
          <Text color={onSurface} maxLines={1} modifiers={[weight(1)]} style={{ fontSize: 13 }}>
            {row.project ? `${row.thread} · ${row.project}` : row.thread}
          </Text>
          <Text color={tints[row.status] ?? muted} maxLines={1} style={{ fontSize: 11 }}>
            {row.label}
          </Text>
        </Row>
      ))}
    </Column>,
  );
}

export default registerWidget("AgentActivity", androidLayout, AgentActivity);
