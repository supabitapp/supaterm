import {
  DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT,
  MAX_WORKFLOW_SKIPPED_RUNS_KEPT,
} from "@supaterm/contracts/settings";
import { isElectron } from "~/env";
import { isMacPlatform } from "~/lib/utils";
import { NumberField, NumberFieldGroup, NumberFieldInput } from "../ui/number-field";
import { commitNumberFieldOnEnter } from "./commitNumberFieldOnEnter";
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
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettingsMixed,
  useScopedSettings,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { hasDesktopNotifications, hasNotificationSound } from "~/threadNotifications";
import { useNotificationMode } from "./useNotificationMode";

import { Button } from "../ui/button";
/** Features still settling in. */
export function LabsSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const { connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const supported = (feature: "workflows" | "threadGroups" | "backgroundCompaction") =>
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(
      (environment) => environment.serverConfig?.environment.capabilities[feature] === true,
    );
  const showThreadGroups = supported("threadGroups");
  const showBackgroundCompaction = supported("backgroundCompaction");
  const showShareLinks = connectedEnvironments.length > 0;
  return (
    <SettingsPageContainer>
      <SettingsSection id="beta" title={gt`Beta`}>
        <FoldBackgroundUpdatesRow />
        {isElectron && !isMacPlatform(navigator.platform) ? <KeepRunningInTrayRow /> : null}
        {supported("workflows") ? (
          <>
            <WorkflowsRow />
            <WorkflowSkippedRunsRow />
          </>
        ) : null}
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
        <SettingsRow
          {...searchableSetting("broadcast-mode")}
          devicePreference
          description={gt`Hide detected emails, IP addresses and API keys on screen. Some details may still be visible. Sent and copied text stays unchanged.`}
          control={
            <SettingsSwitch
              checked={settings.broadcastMode}
              onCheckedChange={(broadcastMode) => updateSettings({ broadcastMode })}
              aria-label={searchableSetting("broadcast-mode").title}
            />
          }
        />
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
        {showShareLinks ? <ShareLinksRow /> : null}
        <DeleteOldToolCallsRow />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function WorkflowsRow() {
  const { connectedEnvironments } = useSettingsScope();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("workflows-beta")}
      settingKeys={["workflowsEnabled"]}
      description={
        <>
          {gt`Run multi-step tasks with agents and approvals. Turning this off pauses existing runs.`}
          {settings.workflowsEnabled ? (
            <>
              {" "}
              <Link
                to="/workflows"
                search={{
                  env:
                    connectedEnvironments.length === 1
                      ? connectedEnvironments[0]?.environmentId
                      : undefined,
                }}
                className="underline underline-offset-2"
              >{gt`Open workflows`}</Link>
            </>
          ) : null}
        </>
      }
      control={
        <ScopedSwitch
          settingKeys={["workflowsEnabled"]}
          checked={settings.workflowsEnabled}
          onCheckedChange={(checked) => updateSettings({ workflowsEnabled: Boolean(checked) })}
          aria-label={gt`Workflows`}
        />
      }
    />
  );
}

const NO_GROUPING: Intl.NumberFormatOptions = { useGrouping: false };

function WorkflowSkippedRunsRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["workflowSkippedRunsKept"]);
  const gt = useGT();
  if (!settings.workflowsEnabled) return null;
  const kept = settings.workflowSkippedRunsKept;
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("workflow-skipped-runs")}
      settingKeys={["workflowSkippedRunsKept"]}
      description={gt`How many skipped runs each workflow keeps in its history. Older skipped runs are deleted; runs that did something are always kept.`}
      resetAction={
        mixed || kept !== DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT ? (
          <SettingResetButton
            label={gt`Reset skipped runs kept to default`}
            onClick={() =>
              updateSettings({ workflowSkippedRunsKept: DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT })
            }
          />
        ) : null
      }
      control={
        <div className="w-24">
          <NumberField
            value={mixed ? null : kept}
            min={0}
            max={MAX_WORKFLOW_SKIPPED_RUNS_KEPT}
            format={NO_GROUPING}
            size="sm"
            onValueCommitted={(value) => {
              if (value === null || !Number.isInteger(value) || (!mixed && value === kept)) return;
              updateSettings({ workflowSkippedRunsKept: value });
            }}
          >
            <NumberFieldGroup>
              <NumberFieldInput
                aria-label={gt`Skipped runs kept`}
                placeholder={mixed ? gt`Mixed` : undefined}
                onKeyDown={commitNumberFieldOnEnter}
              />
            </NumberFieldGroup>
          </NumberField>
        </div>
      }
    />
  );
}

function ShareLinksRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  const messages = useMessages();
  const { connectedEnvironments } = useSettingsScope();
  // Links bring people in from outside, through the relay, so a policy against either turns them off.
  const denial = firstManagedDenial(
    connectedEnvironments.map((environment) => environment.serverConfig?.managedPolicy),
    (policy) =>
      managedCapabilityDenial(policy, "remoteClients", messages) ??
      managedCapabilityDenial(policy, "relay", messages),
  );
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("share-links")}
      settingKeys={["guestSharingEnabled"]}
      // Turning them off still works under such a policy.
      managed={settings.guestSharingEnabled ? undefined : denial}
      description={gt`Open a thread on another device with a link that works in any browser, with no pairing. Follow it live or work with the agent from there. Turning it off pauses every link.`}
      control={
        <ScopedSwitch
          settingKeys={["guestSharingEnabled"]}
          checked={settings.guestSharingEnabled}
          onCheckedChange={(checked) => updateSettings({ guestSharingEnabled: Boolean(checked) })}
          aria-label={gt`Open on another device`}
        />
      }
    />
  );
}

function DeleteOldToolCallsRow() {
  const searchableSetting = useSearchableSetting();
  const { scope, connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  if (
    scope.kind === "project" ||
    scope.kind === "checkout" ||
    connectedEnvironments.length === 0 ||
    connectedEnvironments.some(
      (environment) =>
        environment.serverConfig?.environment.capabilities.deleteOldToolCalls !== true,
    )
  )
    return null;
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("delete-old-tool-calls")}
      settingKeys={["deleteOldToolCalls"]}
      description={gt`Permanently delete tool calls and reasoning after a subagent is idle for 2 days or another thread for 30 days, and long tool input and output from before a compaction after 2 days. Messages and answers stay. Runs only when the database is over 1 GiB.`}
      control={
        <ScopedSwitch
          settingKeys={["deleteOldToolCalls"]}
          checked={settings.deleteOldToolCalls}
          onCheckedChange={(checked) => updateSettings({ deleteOldToolCalls: Boolean(checked) })}
          aria-label={gt`Delete old tool calls`}
        />
      }
    />
  );
}

function KeepRunningInTrayRow() {
  const searchableSetting = useSearchableSetting();
  const { mode, setMode, requesting, permissionMessage } = useNotificationMode();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...searchableSetting("keep-running-in-tray")}
      devicePreference
      description={
        navigator.platform.toLowerCase().includes("linux")
          ? gt`Closing the window keeps Supaterm running in the system tray, so agents and remote connections keep working. Open or quit it from the tray icon. If your desktop has no system tray, closing the window quits Supaterm.`
          : gt`Closing the window keeps Supaterm running in the system tray, so agents and remote connections keep working. Open or quit it from the tray icon.`
      }
      status={permissionMessage}
      control={
        <>
          {settings.keepRunningInTray && !hasDesktopNotifications(mode) ? (
            <Button
              size="xs"
              variant="secondary"
              disabled={requesting}
              onClick={() =>
                void setMode(
                  hasNotificationSound(mode) ? "notifications-and-sound" : "notifications",
                )
              }
            >
              <T>Turn on notifications</T>
            </Button>
          ) : null}
          <SettingsSwitch
            checked={settings.keepRunningInTray}
            onCheckedChange={(checked) => updateSettings({ keepRunningInTray: Boolean(checked) })}
            aria-label={gt`Keep running in tray`}
          />
        </>
      }
    />
  );
}

function FoldBackgroundUpdatesRow() {
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsRow
      {...searchableSetting("fold-background-updates")}
      devicePreference
      description={gt`Fold short subagent and pull request updates once a newer reply replaces them. Expand the work duration to see them again.`}
      control={
        <SettingsSwitch
          checked={settings.foldBackgroundUpdates}
          onCheckedChange={(checked) => updateSettings({ foldBackgroundUpdates: Boolean(checked) })}
          aria-label={gt`Fold background updates`}
        />
      }
    />
  );
}

/** Signed out of Supaterm Connect, the row offers to sign in instead of its switch. */
