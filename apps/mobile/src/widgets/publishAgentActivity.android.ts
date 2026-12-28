import { requireOptionalNativeModule } from "expo";
import { openOnWidgetTap } from "./androidWidgetTaps";
import { type AgentActivitySnapshot, resultExpiry } from "./agentActivitySnapshot";

export async function publishAgentActivity(snapshot: AgentActivitySnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const [{ default: widget }] = await Promise.all([
    import("./AgentActivity"),
    openOnWidgetTap(
      "AgentActivity",
      () => snapshot.rows.find((row) => resultExpiry(row) > Date.now())?.url ?? snapshot.url,
    ),
  ]);
  widget.updateSnapshot(snapshot);
  requireOptionalNativeModule<{ schedule: (name: string, deadlines: number[]) => void }>(
    "SupatermWidgetExpiry",
  )?.schedule(
    "AgentActivity",
    snapshot.headlines.slice(1).map(({ from }) => from),
  );
}
