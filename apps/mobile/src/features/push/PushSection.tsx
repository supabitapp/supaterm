import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@supaterm/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { SettingsSection } from "../settings/components/SettingsSection";
import { disablePush, enablePush, gateway, pushCommand, testPush } from "./mobilePush";
import { pushPhase } from "./subscriptions";

export function PushSection({
  id,
  connected,
  supported,
}: {
  id: EnvironmentId;
  connected: boolean;
  supported: boolean;
}) {
  const gt = useGT();
  const allowed = useAtomValue(pushCommand.permissionAtom(id));
  const phase = useAtomValue(pushPhase(id));
  const enabled = phase === "active" || phase === "enrolling";
  const [busy, setBusy] = useState<"toggle" | "test" | null>(null);
  const [feedback, setFeedback] = useState<string>();
  async function run(action: "toggle" | "test") {
    setBusy(action);
    setFeedback(undefined);
    try {
      if (action === "test") {
        await testPush(id);
        setFeedback(gt`Test notification sent`);
      } else {
        if (enabled) await disablePush(id);
        else await enablePush(id);
      }
    } catch {
      setFeedback(gt`Check your connection and notification permissions, then try again.`);
    }
    setBusy(null);
  }

  if (!supported && !enabled) return null;
  return (
    <SettingsSection title={gt`Thread notifications`}>
      {!gateway ? (
        <ListRowLayout icon="bell.badge" label={gt`Available in preview and production builds`} />
      ) : (
        <ListActionRow
          icon="bell.badge"
          label={enabled ? gt`Turn off notifications` : gt`Turn on notifications`}
          description={gt`Show thread names, projects and models when runs finish or need input.`}
          loading={busy === "toggle"}
          disabled={busy !== null || phase === "loading" || (!enabled && (!connected || !allowed))}
          onPress={() => void run("toggle")}
        />
      )}
      {supported && phase === "active" ? (
        <ListActionRow
          label={gt`Send test notification`}
          loading={busy === "test"}
          disabled={!connected || !allowed || busy !== null}
          onPress={() => void run("test")}
        />
      ) : null}
      {feedback ? <ListRowLayout label={feedback} /> : null}
    </SettingsSection>
  );
}
