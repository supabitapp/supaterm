import { requireOptionalNativeModule } from "expo";
import { agentActivityTimeline, type AgentActivitySnapshot } from "./agentActivitySnapshot";

export async function publishAgentActivity(snapshot: AgentActivitySnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./AgentActivity");
  widget.updateTimeline(agentActivityTimeline(snapshot, snapshot.checkedAt));
}
