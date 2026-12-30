import { NotificationSound } from "@supaterm/contracts/settings";
import { PlayIcon } from "@supaterm/icons";
import * as Schema from "effect/Schema";
import { useEffect, useRef } from "react";
import {
  hasNotificationSound,
  NOTIFICATION_MODE_LABELS,
  previewNotificationSound,
} from "../../threadNotifications";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Select, SelectItem, SelectPopup } from "../ui/select";
import { SettingsSelectTrigger } from "./SettingsSelectTrigger";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useNotificationMode } from "./useNotificationMode";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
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

const soundLabels: Record<NotificationSound, string> = {
  glass: "Glass",
  wood: "Wood",
  synth: "Synth",
  plastic: "Plastic",
  classic: "Classic",
};
const isNotificationSound = Schema.is(NotificationSound);

export function NotificationSoundRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { notificationMode, notificationSound, notificationsOnlyWhenNeeded } = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const enabled = hasNotificationSound(notificationMode);
  const stopPreview = useRef<(() => void) | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Cancel scheduled audio when alerts are muted or the settings page closes.
  useEffect(() => {
    if (!enabled) return;
    return () => stopPreview.current?.();
  }, [enabled]);

  const preview = (sound: NotificationSound) => {
    stopPreview.current?.();
    stopPreview.current = previewNotificationSound(sound, notificationsOnlyWhenNeeded);
  };
  const previewLabel = gt`Preview notification sounds`;
  return (
    <SettingsRow
      {...searchableSetting("notification-sound")}
      aria-disabled={!enabled || undefined}
      control={
        <>
          <SharedTooltipTrigger
            label={previewLabel}
            render={
              <Button
                variant="ghost-muted"
                size="icon"
                disabled={!enabled}
                aria-label={previewLabel}
                onClick={() => preview(notificationSound)}
              />
            }
          >
            <PlayIcon aria-hidden weight="fill" />
          </SharedTooltipTrigger>
          <Select
            value={notificationSound}
            disabled={!enabled}
            onValueChange={(value) => {
              if (!isNotificationSound(value)) return;
              updateSettings({ notificationSound: value });
              preview(value);
            }}
          >
            <SettingsSelectTrigger label={gt`Notification sound`}>
              {soundLabels[notificationSound]}
            </SettingsSelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {NotificationSound.literals.map((value) => (
                <SelectItem key={value} value={value}>
                  {soundLabels[value]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </>
      }
    />
  );
}
