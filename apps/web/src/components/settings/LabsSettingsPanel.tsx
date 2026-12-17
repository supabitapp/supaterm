import {
  backgroundCompactionDescription,
  homeWidgetsDescription,
} from "@supaterm/client-runtime/contract-labels";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";

import { threadPopoutsSupported } from "~/threadPopoutStore";
import { SettingsSwitch } from "./SettingsSwitch";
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
  const supported = (
    feature: "threadGroups" | "backgroundCompaction" | "simlockDeviceHosts" | "homeWidgets",
  ) =>
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(
      (environment) => environment.serverConfig?.environment.capabilities[feature] === true,
    );
  const showThreadGroups = supported("threadGroups");
  const showBackgroundCompaction = supported("backgroundCompaction");
  const showBeta = showThreadGroups || showBackgroundCompaction || threadPopoutsSupported;
  const showSimlockHosts = supported("simlockDeviceHosts");
  const showHomeWidgets = supported("homeWidgets");
  const showAlpha = showSimlockHosts || showHomeWidgets;
  return (
    <SettingsPageContainer>
      {!showBeta && !showAlpha ? (
        <p className="text-sm text-muted-foreground">{gt`No experimental features are available here.`}</p>
      ) : null}
      {showBeta ? (
        <SettingsSection id="beta" title={gt`Beta`}>
          {showThreadGroups ? (
            <SettingsRow
              serverScoped
              {...searchableSetting("thread-groups")}
              settingKeys={["threadGroupsEnabled"]}
              description={gt`Group sidebar threads across projects and machines. Right-click a thread and choose Add to group or Move to group; forks and agent-started threads join automatically. Agents on enabled machines can view and edit groups. Turning this off hides groups without deleting them.`}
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
          {showThreadGroups ? (
            <SettingsRow
              {...searchableSetting("thread-group-tint")}
              devicePreference
              description={gt`Tint a thread group and its threads with the group's icon color.`}
              control={
                <SettingsSwitch
                  checked={settings.sidebarThreadGroupTint}
                  onCheckedChange={(checked) =>
                    updateSettings({ sidebarThreadGroupTint: Boolean(checked) })
                  }
                  aria-label={gt`Group color background`}
                />
              }
            />
          ) : null}
          {showBackgroundCompaction ? (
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
                <SettingsSwitch
                  checked={settings.threadPopoutWindowsEnabled}
                  onCheckedChange={(checked) =>
                    updateSettings({ threadPopoutWindowsEnabled: Boolean(checked) })
                  }
                  aria-label={gt`Thread pop-out windows`}
                />
              }
            />
          ) : null}
        </SettingsSection>
      ) : null}
      {showAlpha ? (
        <SettingsSection id="alpha" title={gt`Alpha`}>
          {showSimlockHosts ? <SimlockHostsRow /> : null}
          {showHomeWidgets ? (
            <SettingsRow
              serverScoped
              {...searchableSetting("home-widgets")}
              settingKeys={["homeWidgetsEnabled"]}
              description={m(homeWidgetsDescription)}
              control={
                <ScopedSwitch
                  settingKeys={["homeWidgetsEnabled"]}
                  checked={settings.homeWidgetsEnabled}
                  onCheckedChange={(checked) =>
                    updateSettings({ homeWidgetsEnabled: Boolean(checked) })
                  }
                  aria-label={gt`Custom Home Screen widgets`}
                />
              }
            />
          ) : null}
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}

function SimlockHostsRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const setting = searchableSetting("simlock-hosts");
  return (
    <SettingsRow
      serverScoped
      {...setting}
      settingKeys={["simlockDeviceHostsEnabled"]}
      description={
        <T>
          Add your own{" "}
          <a
            href="https://incubator.callstack.com/simlock/"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            Simlock
          </a>{" "}
          pool in{" "}
          <Link to="/settings/devices" className="underline underline-offset-2">
            Devices
          </Link>{" "}
          to lease simulators and emulators. This feature may change or break. Supaterm never
          installs Simlock.
        </T>
      }
      control={
        <ScopedSwitch
          settingKeys={["simlockDeviceHostsEnabled"]}
          checked={settings.simlockDeviceHostsEnabled}
          onCheckedChange={(checked) =>
            updateSettings({ simlockDeviceHostsEnabled: Boolean(checked) })
          }
          aria-label={setting.title}
        />
      }
    />
  );
}
