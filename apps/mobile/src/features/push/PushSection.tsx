import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@supaterm/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { SettingsSection } from "../settings/components/SettingsSection";
import { disablePush, enablePush, gateway, pushCommand, pushEnabled, testPush } from "./mobilePush";

export function PushSection({ id, connected }: { id: EnvironmentId; connected: boolean }) {
  const gt = useGT();
  const allowed = useAtomValue(pushCommand.permissionAtom(id));
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<"toggle" | "test" | null>(null);
  const [feedback, setFeedback] = useState<string>();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reads the phone's persisted opt-in for this environment
  useEffect(() => {
    let active = true;
    if (gateway)
      void pushEnabled(id).then(
        (value) => {
          if (active) setEnabled(value);
        },
        () => {
          if (active)
            setFeedback(gt`Check your connection and notification permissions, then try again.`);
        },
      );
    return () => {
      active = false;
    };
  }, [id, gt]);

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
        setEnabled((previous) => !previous);
      }
    } catch {
      setFeedback(gt`Check your connection and notification permissions, then try again.`);
    }
    setBusy(null);
  }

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
          disabled={busy !== null || enabled === null || (!enabled && (!connected || !allowed))}
          onPress={() => void run("toggle")}
        />
      )}
      {enabled ? (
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
