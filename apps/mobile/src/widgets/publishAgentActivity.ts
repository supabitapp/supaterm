import { activityResultRetentionMs } from "@supaterm/shared/mobilePush";
import { requireOptionalNativeModule } from "expo";
import { openOnWidgetTap } from "./androidWidgetTaps";
import { type AgentActivitySnapshot, agentActivityStaleMs } from "./agentActivitySnapshot";

export async function publishAgentActivity(snapshot: AgentActivitySnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const [{ default: widget }] = await Promise.all([
    import("./AgentActivity.android"),
    openOnWidgetTap("AgentActivity", snapshot.rows[0]?.url ?? snapshot.url),
  ]);
  widget.updateSnapshot(snapshot);
  requireOptionalNativeModule<{ schedule: (name: string, deadlines: number[]) => void }>(
    "SupatermWidgetExpiry",
  )?.schedule("AgentActivity", [
    snapshot.checkedAt + agentActivityStaleMs,
    ...snapshot.rows.flatMap((row) =>
      row.status === "completed" || row.status === "failed"
        ? [row.at + activityResultRetentionMs]
        : [],
    ),
  ]);
}
