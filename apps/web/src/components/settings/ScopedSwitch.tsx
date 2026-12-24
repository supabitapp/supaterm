import type { ServerSettings } from "@supaterm/contracts/settings";
import type { ComponentProps } from "react";

import { SettingsSwitch } from "./SettingsSwitch";
import { useScopedSettingsMixed } from "./useScopedSettings";

export function ScopedSwitch({
  settingKeys,
  checked,
  ...props
}: ComponentProps<typeof SettingsSwitch> & { settingKeys: readonly (keyof ServerSettings)[] }) {
  const mixed = useScopedSettingsMixed(settingKeys);
  return <SettingsSwitch {...props} mixed={mixed} checked={mixed ? false : checked} />;
}
