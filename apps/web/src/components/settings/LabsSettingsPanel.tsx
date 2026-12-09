import { useGT } from "gt-react";

import { ScopedSwitch } from "./ScopedSwitch";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

/** Features still settling in. */
export function LabsSettingsPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  // An older server has no thread groups, though its settings decode the switch as on.
  const threadGroupsSupported =
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(
      (environment) => environment.serverConfig?.environment.capabilities.threadGroups === true,
    );
  if (!threadGroupsSupported) return <SettingsPageContainer>{null}</SettingsPageContainer>;
  return (
    <SettingsPageContainer>
      <SettingsSection id="beta" title={gt`Beta`}>
        <SettingsRow
          serverScoped
          {...searchableSetting("thread-groups")}
          settingKeys={["threadGroupsEnabled"]}
          description={gt`Keep this machine's related threads together in the sidebar, with threads from other projects and machines. Its agents can read and change groups. Each machine has its own setting. While off, its threads keep their groups but nothing shows them.`}
          control={
            <ScopedSwitch
              settingKeys={["threadGroupsEnabled"]}
              checked={settings.threadGroupsEnabled}
              onCheckedChange={(checked) =>
                updateSettings({ threadGroupsEnabled: Boolean(checked) })
              }
              aria-label={gt`Thread groups`}
            />
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
