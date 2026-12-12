import { backgroundCompactionDescription } from "@supaterm/client-runtime/contract-labels";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";

import { threadPopoutsSupported } from "~/threadPopoutStore";
import { Switch } from "../ui/switch";
import { ScopedSwitch } from "./ScopedSwitch";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

/** Features still settling in. */
export function LabsSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const { connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const supported = (feature: "threadGroups" | "backgroundCompaction") =>
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(
      (environment) => environment.serverConfig?.environment.capabilities[feature] === true,
    );
  return (
    <SettingsPageContainer>
      <SettingsSection id="beta" title={gt`Beta`}>
        {supported("threadGroups") ? (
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
        ) : null}
        {supported("backgroundCompaction") ? (
          <SettingsRow
            serverScoped
            {...searchableSetting("background-compaction-beta")}
            settingKeys={["backgroundCompactionEnabled"]}
            description={m(backgroundCompactionDescription)}
            control={
              <ScopedSwitch
                settingKeys={["backgroundCompactionEnabled"]}
                checked={settings.backgroundCompactionEnabled}
                onCheckedChange={(checked) =>
                  updateSettings({ backgroundCompactionEnabled: Boolean(checked) })
                }
                aria-label={gt`Background compaction`}
              />
            }
          />
        ) : null}
        {threadPopoutsSupported ? (
          <SettingsRow
            {...searchableSetting("thread-popout-windows")}
            devicePreference
            description={gt`Open a thread in its own window, from its title or right-click menu.`}
            control={
              <Switch
                checked={settings.threadPopoutWindowsEnabled}
                onCheckedChange={(checked) =>
                  updateSettings({ threadPopoutWindowsEnabled: Boolean(checked) })
                }
                aria-label={gt`Thread pop-out windows`}
              />
            }
          />
        ) : null}
        {connectedEnvironments.length > 0 &&
        connectedEnvironments.every(
          (environment) =>
            environment.serverConfig?.environment.capabilities.simlockDeviceHosts === true,
        ) ? (
          <SimlockHostsRow />
        ) : null}
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function SimlockHostsRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("simlock-hosts")}
      settingKeys={["simlockDeviceHostsEnabled"]}
      description={
        <T>
          Let the Device panel lease simulators and emulators from your own{" "}
          <a
            href="https://incubator.callstack.com/simlock/"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            Simlock
          </a>{" "}
          pool, added in{" "}
          <Link to="/settings/devices" className="underline underline-offset-2">
            Devices
          </Link>
          . An alpha that may change or break. Supaterm never installs Simlock.
        </T>
      }
      control={
        <ScopedSwitch
          settingKeys={["simlockDeviceHostsEnabled"]}
          checked={settings.simlockDeviceHostsEnabled}
          onCheckedChange={(checked) =>
            updateSettings({ simlockDeviceHostsEnabled: Boolean(checked) })
          }
          aria-label={gt`Simlock device hosts`}
        />
      }
    />
  );
}
