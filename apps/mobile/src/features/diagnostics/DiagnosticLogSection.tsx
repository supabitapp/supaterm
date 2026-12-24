import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { logLevels, type LogSettings } from "../../lib/diagnosticLog";
import { formatBytes } from "../../lib/formatBytes";
import { useInlineConfirm } from "../../lib/useInlineConfirm";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { defaults, flushLogs } from "./diagnosticLogging";
import { clearLogs, exportLogs, logSize, subscribeLogSize } from "./logFiles";

export function DiagnosticLogSection() {
  const gt = useGT();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const ready = AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const settings = (ready && preferences.value.diagnosticLogging) || defaults;
  const bytes = useSyncExternalStore(subscribeLogSize, logSize);
  const [busy, setBusy] = useState<"save" | "export" | "clear" | null>(null);
  const [failed, setFailed] = useState(false);
  const confirm = useInlineConfirm<"logs">();
  const labels = {
    error: gt`Error`,
    warn: gt`Warning`,
    info: gt`Info`,
    debug: gt`Debug`,
    trace: gt({ context: "diagnostic log level" })`Trace`,
  };
  const update = async (diagnosticLogging: LogSettings) => {
    setBusy("save");
    const result = await save({ diagnosticLogging });
    setFailed(AsyncResult.isFailure(result));
    setBusy(null);
  };
  const manage = async (action: "clear" | "export") => {
    setBusy(action);
    setFailed(false);
    try {
      await flushLogs();
      if (action === "clear") await clearLogs();
      else await exportLogs(settings);
    } catch {
      setFailed(true);
    }
    setBusy(null);
  };
  return (
    <>
      <SettingsSection
        title={gt`Diagnostic logs`}
        problem={
          failed || bytes === "failed"
            ? gt`Could not access diagnostic logs. Try again.`
            : undefined
        }
        footer={gt`Logs stay on this device for up to 7 days or 5 MB. Review the file before sharing.`}
      >
        <SettingsSwitchRow
          icon="doc.text"
          label={gt`Enable logging`}
          value={settings.enabled}
          disabled={!ready || busy !== null}
          onValueChange={(enabled) => void update({ ...settings, enabled })}
        />
        <ListRowSeparator hasLeading />
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Log level` + ", " + labels[settings.level]}
          title={gt`Log level`}
          actions={logLevels.map((level) => ({
            id: level,
            title: labels[level],
            state: level === settings.level ? "on" : "off",
            attributes: { disabled: !ready || busy !== null },
          }))}
          onPressAction={({ nativeEvent }) => {
            const level = logLevels.find((value) => value === nativeEvent.event);
            if (level) void update({ ...settings, level });
          }}
        >
          <SettingsRow
            icon="slider.horizontal.3"
            accessory="menu"
            label={gt`Log level`}
            valuePosition="trailing"
            value={labels[settings.level]}
          />
        </Menu>
        <ListRowSeparator hasLeading />
        <ListActionRow
          icon="square.and.arrow.up"
          label={gt`Export logs`}
          detail={typeof bytes === "number" ? formatBytes(bytes) : undefined}
          disabled={bytes === "loading" || bytes === 0 || busy !== null}
          loading={busy === "export"}
          onPress={() => void manage("export")}
        />
      </SettingsSection>
      <SettingsSection>
        <ListActionRow
          icon="trash"
          tone="danger"
          label={confirm.armed === "logs" ? gt`Confirm clearing logs` : gt`Clear logs`}
          disabled={bytes === "loading" || bytes === 0 || busy !== null}
          loading={busy === "clear"}
          {...confirm.bind("logs", () => void manage("clear"))}
        />
      </SettingsSection>
    </>
  );
}
