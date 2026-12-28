import { NOTIFICATION_MODE_LABELS } from "../../threadNotifications";
import { Select, SelectItem, SelectPopup } from "../ui/select";
import { SettingsSelectTrigger } from "./SettingsSelectTrigger";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useNotificationMode } from "./useNotificationMode";
import { useGT, useMessages } from "gt-react";

export function NotificationSettings() {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const { mode, setMode, requesting, permissionMessage } = useNotificationMode();

  return (
    <SettingsRow
      {...searchableSetting("thread-notifications")}
      description={gt`System alerts when a thread finishes, fails, or needs you. This device only.`}
      status={
        permissionMessage ? (
          <p role="alert" className="text-pretty leading-normal text-destructive">
            {permissionMessage}
          </p>
        ) : null
      }
      control={
        <Select
          value={mode}
          disabled={requesting}
          onValueChange={async (value) => {
            if (
              value !== "off" &&
              value !== "notifications" &&
              value !== "sound" &&
              value !== "notifications-and-sound"
            )
              return;
            await setMode(value);
          }}
        >
          <SettingsSelectTrigger label={gt`Thread notifications`}>
            {m(NOTIFICATION_MODE_LABELS[mode])}
          </SettingsSelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
              <SelectItem key={value} hideIndicator value={value}>
                {m(label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
