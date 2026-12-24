import { useAtomValue } from "@effect/atom-react";
import {
  mcpFailureKey,
  mcpFailureSettingPath,
  mcpFailureSource,
  mcpFailuresInScope,
  projectCheckouts,
  type McpServerFailure,
  type McpServerSource,
} from "@supaterm/client-runtime/tools-settings";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { isManagedSettingPath } from "@supaterm/contracts/managedPolicy";
import { isAgentMcpServerOff } from "@supaterm/shared/agentTools";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { mcpFailuresByEnvironmentAtom } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOpenWorkspaceDetail } from "../layout/useOpenWorkspaceDetail";
import { McpSignInSheet, type McpSignInTarget } from "../threads/McpSignInSheet";
import { SettingsSection } from "./components/SettingsSection";
import {
  RowAction,
  RowActions,
  ToolRow,
  useFailureAlert,
  useRemoveMcpServer,
  type ToolAction,
} from "./McpServerRows";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

export type McpServerSettings = ReturnType<typeof useMcpServerSettings>;

/** One environment's MCP settings in the chosen project scope, and what this connection may change. */
export function useMcpServerSettings(target: SettingsTarget) {
  const gt = useGT();
  const { environmentId } = target;
  const { settings, managedPolicy: policy } = target.serverConfig;
  const { selectedTargets, selectedProjectKey, projectGroups } = useSettingsEnvironmentFilter();
  const groups = projectGroups.map((group) => ({
    key: group.key,
    label: group.label,
    projects: group.members.map((member) => member.project),
  }));
  const projectScoped = selectedProjectKey !== null;
  // The selected project on this environment: one entry, or one per checkout it has here.
  const projects = (
    groups.find((group) => group.key === selectedProjectKey)?.projects ?? []
  ).filter((project) => project.environmentId === environmentId);
  const canManage = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(environmentId),
  );
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  return {
    environmentId,
    settings,
    policy,
    groups,
    projectScoped,
    projects,
    canManage,
    canWriteSettings,
    // The environment's servers are environment-wide, like the other settings a project can't change.
    canEdit: canManage && !projectScoped,
    writeDisabledReason:
      canManage && !canWriteSettings
        ? gt`This connection lacks permission to change settings on the selected environment.`
        : undefined,
    editDisabledReason:
      canManage && projectScoped
        ? gt`These servers apply to the whole environment. Select All projects to change them.`
        : undefined,
    managed: policy && gt`Managed by ${{ organization: policy.organization }}.`,
    titled: (title: string) =>
      selectedTargets.length > 1 ? gt`${{ title }} · ${{ label: target.label }}` : title,
  };
}

/**
 * The servers agents couldn't start or sign in to, and the agents' own servers that are turned off.
 * As on web, Settings shows them under Tools with the MCP gateway on, and under Providers with it off.
 */
export function McpServerNotices({
  scope,
  onSignIn,
}: {
  readonly scope: McpServerSettings;
  readonly onSignIn: (target: McpSignInTarget) => void;
}) {
  const gt = useGT();
  const {
    environmentId,
    settings,
    policy,
    groups,
    projectScoped,
    projects,
    canManage,
    canWriteSettings,
    canEdit,
    writeDisabledReason,
    editDisabledReason,
    managed,
    titled,
  } = scope;
  const failures = mcpFailuresInScope(
    useAtomValue(mcpFailuresByEnvironmentAtom),
    environmentId,
    projectScoped ? projects.map((project) => project.id) : null,
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const alertFailure = useFailureAlert();
  if (!canManage) return null;

  const removalDisabledReason = ({ definedBy }: McpServerFailure) =>
    definedBy === "project"
      ? writeDisabledReason
      : (editDisabledReason ?? (definedBy === "agent" ? writeDisabledReason : undefined));

  const checkouts = failures.length > 0 ? projectCheckouts(environmentId, groups) : new Map();
  const failuresFooter = failures
    .filter((failure) => mcpFailureSource(settings, failure) !== null)
    .map(removalDisabledReason)
    .find((reason) => reason !== undefined);
  const disabledServers = settings.disabledAgentMcpServers.filter((name) =>
    projects.length === 0
      ? isAgentMcpServerOff(settings, name, null)
      : projects.every(({ id }) => isAgentMcpServerOff(settings, name, id)),
  );
  const disabledServersLocked = isManagedSettingPath(policy, "disabledAgentMcpServers")
    ? managed
    : undefined;
  const disabledServersFooter = disabledServersLocked ?? editDisabledReason ?? writeDisabledReason;
  return (
    <>
      {failures.length > 0 ? (
        <SettingsSection
          separated
          title={titled(gt`Needs attention`)}
          {...(failuresFooter === undefined ? {} : { footer: failuresFooter })}
        >
          {failures.map((failure) => {
            const { definedBy, projectId } = failure;
            const checkout = projectId ? checkouts.get(projectId) : undefined;
            const locked = isManagedSettingPath(policy, mcpFailureSettingPath(failure))
              ? managed
              : undefined;
            return (
              <McpFailureRow
                key={mcpFailureKey(failure)}
                environmentId={environmentId}
                failure={failure}
                source={mcpFailureSource(settings, failure)}
                checkoutLabel={projectId ? (checkout?.label ?? projectId) : undefined}
                projectLabel={
                  definedBy === "project"
                    ? (checkout?.workspaceRoot ?? projectId ?? undefined)
                    : undefined
                }
                lockedReason={locked}
                canRemove={locked === undefined && removalDisabledReason(failure) === undefined}
                onSignIn={onSignIn}
              />
            );
          })}
        </SettingsSection>
      ) : null}
      {disabledServers.length > 0 ? (
        <SettingsSection
          separated
          title={titled(gt`Disabled agent servers`)}
          {...(disabledServersFooter === undefined ? {} : { footer: disabledServersFooter })}
        >
          {disabledServers.map((name) => (
            <ToolRow
              key={name}
              title={name}
              dimmed
              trailing={
                <RowAction
                  label={gt({ context: "lets agents load an MCP server again" })`Turn on`}
                  accessibilityLabel={gt`Turn ${{ server: name }} back on for agents in Supaterm`}
                  disabled={!canEdit || !canWriteSettings || disabledServersLocked !== undefined}
                  onPress={() =>
                    void updateSettings({
                      environmentId,
                      input: { patch: { setAgentMcpServerOff: { name, off: false } } },
                    }).then(alertFailure)
                  }
                />
              }
            />
          ))}
        </SettingsSection>
      ) : null}
    </>
  );
}

/** The notices where nothing else on the page opens a sheet. */
export function ProviderMcpNotices({ target }: { readonly target: SettingsTarget }) {
  const [signingIn, setSigningIn] = useState<McpSignInTarget | null>(null);
  return (
    <>
      <McpServerNotices scope={useMcpServerSettings(target)} onSignIn={setSigningIn} />
      {signingIn === null ? null : (
        <McpSignInSheet
          environmentId={target.environmentId}
          target={signingIn}
          onClose={() => setSigningIn(null)}
        />
      )}
    </>
  );
}

function McpFailureRow(props: {
  readonly environmentId: EnvironmentId;
  readonly failure: McpServerFailure;
  readonly source: McpServerSource | null;
  readonly checkoutLabel: string | undefined;
  readonly projectLabel: string | undefined;
  readonly lockedReason: string | undefined;
  readonly canRemove: boolean;
  readonly onSignIn: (target: McpSignInTarget) => void;
}) {
  const gt = useGT();
  const openDetail = useOpenWorkspaceDetail();
  const { removing, remove } = useRemoveMcpServer(props.environmentId);
  const { source } = props;
  const { name, provider, signIn } = props.failure;
  const actions: ToolAction[] = [];
  if (signIn) {
    actions.push(
      {
        id: "sign-in",
        label: gt`Sign in`,
        accessibilityLabel: gt`Sign in to ${{ server: name }}`,
        onPress: () => props.onSignIn({ ...signIn, server: name }),
        primary: true,
      },
      {
        id: "thread",
        label: gt`Open thread`,
        onPress: () =>
          openDetail({
            name: "Thread",
            params: {
              environmentId: String(props.environmentId),
              threadId: String(signIn.threadId),
            },
          }),
      },
    );
  }
  if (source !== null) {
    actions.push({
      id: "remove",
      label: gt`Remove`,
      accessibilityLabel: gt`Remove ${{ server: name }} from Supaterm`,
      destructive: true,
      disabled: removing || !props.canRemove,
      onPress: () => remove(name, source, props.projectLabel),
    });
  }
  return (
    <ToolRow
      title={name}
      detail={signIn ? gt`${{ provider }} needs a sign-in` : gt`Failed to start in ${{ provider }}`}
      note={props.checkoutLabel}
      locked={source === null ? undefined : props.lockedReason}
      trailing={actions.length > 0 ? <RowActions name={name} actions={actions} /> : undefined}
    />
  );
}
