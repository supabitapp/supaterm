import {
  backgroundCompactionDescription,
  managedCapabilityDenial,
} from "@supaterm/client-runtime/contract-labels";
import { firstManagedDenial } from "@supaterm/client-runtime/managed-policy";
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
  const supported = (feature: "threadGroups" | "backgroundCompaction" | "simlockDeviceHosts") =>
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(
      (environment) => environment.serverConfig?.environment.capabilities[feature] === true,
    );
  const showThreadGroups = supported("threadGroups");
  const showBackgroundCompaction = supported("backgroundCompaction");
  const showGuestLinks = connectedEnvironments.length > 0;
  const showBeta =
    showThreadGroups || showBackgroundCompaction || showGuestLinks || threadPopoutsSupported;
  const showAlpha = supported("simlockDeviceHosts");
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
          {showGuestLinks ? <GuestLinksRow /> : null}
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
        </SettingsSection>
      ) : null}
      {showAlpha ? (
        <SettingsSection id="alpha" title={gt`Alpha`}>
          <SimlockHostsRow />
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}

function GuestLinksRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  const messages = useMessages();
  const { connectedEnvironments } = useSettingsScope();
  // Guests arrive through Tailscale HTTPS, so a policy that turns remote clients off turns this off too.
  const remoteClientsDenial = firstManagedDenial(
    connectedEnvironments.map((environment) => environment.serverConfig?.managedPolicy),
    (policy) => managedCapabilityDenial(policy, "remoteClients", messages),
  );
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("guest-links")}
      settingKeys={["guestSharingEnabled"]}
      // Turning guest links off still works without remote clients.
      managed={settings.guestSharingEnabled ? undefined : remoteClientsDenial}
      description={gt`Share a thread with a guest who watches it live in a browser. Their messages wait for you or go straight to the agent, as you choose. Needs Tailscale HTTPS, which you turn on in Settings → Connections. Turning it off pauses every guest link.`}
      control={
        <ScopedSwitch
          settingKeys={["guestSharingEnabled"]}
          checked={settings.guestSharingEnabled}
          onCheckedChange={(checked) => updateSettings({ guestSharingEnabled: Boolean(checked) })}
          aria-label={gt`Guest links`}
        />
      }
    />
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
