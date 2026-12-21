import {
  DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT,
  MAX_WORKFLOW_SKIPPED_RUNS_KEPT,
} from "@supaterm/contracts";
import { NumberField, NumberFieldGroup, NumberFieldInput } from "../ui/number-field";
import { commitNumberFieldOnEnter } from "./commitNumberFieldOnEnter";
import {
  backgroundCompactionDescription,
  managedCapabilityDenial,
} from "@supaterm/client-runtime/contract-labels";
import { firstManagedDenial } from "@supaterm/client-runtime/managed-policy";
import { ArrowRightIcon } from "@supaterm/icons";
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

/** Features still settling in. */
export function LabsSettingsPanel() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const { connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const supported = (
    feature:
      | "workflows"
      | "threadGroups"
      | "backgroundCompaction"
      | "simlockDeviceHosts"
      | "agentMcpServerUpdates",
  ) =>
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(
      (environment) => environment.serverConfig?.environment.capabilities[feature] === true,
    );
  const showThreadGroups = supported("threadGroups");
  const showBackgroundCompaction = supported("backgroundCompaction");
  const showSimlock = supported("simlockDeviceHosts");
  const showGateway = supported("agentMcpServerUpdates");
  const showGuestLinks = connectedEnvironments.length > 0;
  return (
    <SettingsPageContainer>
      <SettingsSection id="beta" title={gt`Beta`}>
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
        {showGuestLinks ? <GuestLinksRow /> : null}
      </SettingsSection>
      {showGateway || showSimlock ? (
        <SettingsSection id="alpha" title={gt`Alpha`}>
          {showGateway ? <McpGatewayRow /> : null}
          {showSimlock ? <SimlockHostsRow /> : null}
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}

function McpGatewayRow() {
  const searchableSetting = useSearchableSetting();
  const { environment } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsRow
      serverScoped
      {...searchableSetting("mcp-gateway-beta")}
      settingKeys={["mcpGatewayEnabled"]}
      description={
        <span className="grid max-w-prose gap-2 text-pretty">
          <span>
            <T>
              Share each HTTP server’s sign-in across agents. Supaterm keeps credentials out of
              agent configs.
            </T>
          </span>
          {environment?.serverConfig?.settings.mcpGatewayEnabled && (
            <>
              <span>
                <T>Sign in through Tools, then restart any open agent sessions.</T>
              </span>
              <Link
                to="/settings/tools"
                search={{ machine: environment.environmentId }}
                className="inline-flex w-fit items-center gap-1 rounded-sm font-medium text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                <T>Manage MCP servers</T>
                <ArrowRightIcon aria-hidden className="size-3.5" />
              </Link>
            </>
          )}
        </span>
      }
      control={
        <ScopedSwitch
          settingKeys={["mcpGatewayEnabled"]}
          checked={settings.mcpGatewayEnabled}
          onCheckedChange={(checked) => updateSettings({ mcpGatewayEnabled: Boolean(checked) })}
          aria-label={gt`MCP gateway`}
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
