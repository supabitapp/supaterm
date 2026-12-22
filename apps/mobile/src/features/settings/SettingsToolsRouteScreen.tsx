import { useAtomValue } from "@effect/atom-react";
import {
  classifyMcpServerGroup,
  configOf,
  hasMcpGateway,
  MCP_SERVER_GROUP_LABELS,
  mcpServerNote,
  mcpServerNoteCopy,
  mcpServerStartup,
  sortMcpServers,
} from "@supaterm/client-runtime/tools-settings";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  isManagedSettingPath,
  type McpGatewayServer,
  type McpServerConfig,
} from "@supaterm/contracts";
import { isAgentMcpServerOff } from "@supaterm/shared/agentTools";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { McpSignInSheet } from "../threads/McpSignInSheet";
import { SettingsScreen } from "./components/SettingsScreen";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

/**
 * Settings → Tools, as on web: each environment's own MCP servers with the sign-ins Supaterm holds
 * for them, and the agents' own servers that are turned off. Adding and editing a server stay on
 * web and desktop.
 */
export function SettingsToolsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { selectedTargets, selectedProjectKey } = useSettingsEnvironmentFilter();
  const targets = selectedTargets.filter(hasMcpGateway);
  return (
    <SettingsScreen title={gt`Tools`} menus={[environmentMenu]}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {targets.length === 0 ? (
          <Text className="px-2 text-base text-foreground-muted">
            {selectedTargets.length === 0
              ? gt`Use the filter above to select a connected environment.`
              : gt`The MCP gateway is off. Turn it on in Labs to use sign-ins here.`}
          </Text>
        ) : (
          targets.map((target) => (
            <EnvironmentTools
              key={target.environmentId}
              target={target}
              labelled={selectedTargets.length > 1}
              projectScoped={selectedProjectKey !== null}
            />
          ))
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

type RenderStartup = (name: string, server: McpServerConfig | undefined) => ReactNode;

function EnvironmentTools(props: {
  readonly target: SettingsTarget;
  readonly labelled: boolean;
  readonly projectScoped: boolean;
}) {
  const gt = useGT();
  const environmentId = props.target.environmentId;
  const settings = props.target.serverConfig.settings;
  const policy = props.target.serverConfig.managedPolicy;
  const canManage = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(environmentId),
  );
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  // The environment's servers are environment-wide, like the other settings a project can't change.
  const canEdit = canManage && !props.projectScoped;
  const editDisabledReason =
    canManage && props.projectScoped
      ? gt`These servers apply to the whole environment. Select All projects to change them.`
      : undefined;
  const writeDisabledReason =
    canManage && !canWriteSettings
      ? gt`This connection lacks permission to change settings on the selected environment.`
      : undefined;
  const managed = policy && gt`Managed by ${{ organization: policy.organization }}.`;
  const disabledServersLocked = isManagedSettingPath(policy, "disabledAgentMcpServers")
    ? managed
    : undefined;
  const update = useAtomCommand(serverEnvironment.updateSettings);
  const alertFailure = useFailureAlert();
  const startup: RenderStartup = (name, server) => {
    const state = mcpServerStartup(settings, policy, name, server);
    if (!canManage || !state) return null;
    const label = gt`Start with every Claude session`;
    return (
      <View className="min-h-12 flex-row items-center gap-3">
        <Text textRole="body" className="flex-1 text-foreground">
          {label}
        </Text>
        <ThemedSwitch
          accessibilityLabel={`${name}, ${label}`}
          disabled={!canEdit || !canWriteSettings || state.disabled}
          value={state.value}
          onValueChange={(eager) =>
            void update({
              environmentId,
              input: { patch: { setMcpServerEager: { name, eager } } },
            }).then(alertFailure)
          }
        />
      </View>
    );
  };
  const titled = (title: string) =>
    props.labelled ? gt`${{ title }} · ${{ label: props.target.label }}` : title;

  return (
    <>
      <McpServerSection
        environmentId={environmentId}
        title={titled(gt`MCP servers`)}
        configs={settings.mcpServers}
        startup={startup}
        canManage={canManage}
        canEdit={canEdit}
        editDisabledReason={editDisabledReason}
        lockedReason={(name) =>
          isManagedSettingPath(policy, `mcpServers.${name}`) ? managed : undefined
        }
      />
      {canManage ? (
        <DisabledAgentServerSection
          environmentId={environmentId}
          title={titled(gt`Disabled agent servers`)}
          names={settings.disabledAgentMcpServers.filter((name) =>
            isAgentMcpServerOff(settings, name, null),
          )}
          canSwitch={canEdit && canWriteSettings && disabledServersLocked === undefined}
          disabledReason={disabledServersLocked ?? editDisabledReason ?? writeDisabledReason}
        />
      ) : null}
    </>
  );
}

function McpServerSection(props: {
  readonly environmentId: SettingsTarget["environmentId"];
  readonly title: string;
  readonly startup: RenderStartup;
  readonly configs: Readonly<Record<string, McpServerConfig>>;
  readonly canManage: boolean;
  readonly canEdit: boolean;
  readonly editDisabledReason: string | undefined;
  readonly lockedReason: (name: string) => string | undefined;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({ environmentId: props.environmentId, input: {} }),
  );
  const [signingIn, setSigningIn] = useState<string | null>(null);
  const footer = props.editDisabledReason === undefined ? {} : { footer: props.editDisabledReason };

  if (query.data === null) {
    return (
      <SettingsSection title={props.title} {...footer}>
        {query.error === null ? (
          <View
            accessibilityRole="progressbar"
            className="min-h-14 flex-row items-center gap-3 px-4 py-3"
          >
            <AppActivityIndicator size="small" />
            <Text textRole="body" className="flex-1 text-foreground-muted">
              {gt`Checking your MCP servers…`}
            </Text>
          </View>
        ) : (
          <ToolRow
            title={gt`Couldn't check your MCP servers`}
            detail={query.error}
            actions={<RowAction label={gt`Try again`} onPress={() => query.refresh()} />}
          />
        )}
      </SettingsSection>
    );
  }
  if (query.data.servers.length === 0) {
    return (
      <SettingsSection title={props.title} {...footer}>
        <ToolRow
          title={gt`No MCP servers`}
          detail={gt`No MCP servers configured on this environment.`}
        />
      </SettingsSection>
    );
  }
  return (
    <>
      <SettingsSection title={props.title} {...footer}>
        {sortMcpServers(query.data.servers).map((server, index) => {
          const lockedReason = props.lockedReason(server.name);
          return (
            <McpServerRow
              key={server.name}
              environmentId={props.environmentId}
              server={server}
              config={configOf(props.configs, server.name)}
              startup={props.startup}
              separated={index > 0}
              canManage={props.canManage}
              canEdit={props.canEdit && lockedReason === undefined}
              lockedReason={lockedReason}
              isRefreshing={query.isPending}
              onSignIn={() => setSigningIn(server.name)}
              onRecheck={() => query.refresh()}
            />
          );
        })}
      </SettingsSection>
      {signingIn !== null ? (
        <McpSignInSheet
          environmentId={props.environmentId}
          target={{ gateway: true, server: signingIn }}
          onClose={() => setSigningIn(null)}
        />
      ) : null}
    </>
  );
}

function McpServerRow(props: {
  readonly environmentId: SettingsTarget["environmentId"];
  readonly server: McpGatewayServer;
  readonly startup: RenderStartup;
  readonly config: McpServerConfig | undefined;
  readonly separated: boolean;
  readonly canManage: boolean;
  readonly canEdit: boolean;
  readonly lockedReason: string | undefined;
  readonly isRefreshing: boolean;
  readonly onSignIn: () => void;
  readonly onRecheck: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { server, config } = props;
  const signOut = useAtomCommand(serverEnvironment.mcpGatewaySignOut);
  const save = useAtomCommand(serverEnvironment.updateSettings);
  const [busy, setBusy] = useState(false);
  const note = mcpServerNote(server, config);
  const copy = note === null ? null : mcpServerNoteCopy(note, false);
  const offersSignIn = server.signIn === "signed-out" && server.unavailable === undefined;
  const alertFailure = useFailureAlert();
  const run = async (action: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    setBusy(true);
    alertFailure(await action());
    setBusy(false);
  };
  const group = classifyMcpServerGroup(server);
  const remove = () =>
    void Dialog.confirm({
      title: gt`Remove ${{ server: server.name }}?`,
      message:
        config?.transport.type === "http"
          ? gt`Supaterm signs out unless another configuration uses this sign-in.`
          : gt`Agents stop getting it from Supaterm.`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void run(() =>
          save({
            environmentId: props.environmentId,
            input: { patch: { mcpServers: { [server.name]: null } } },
          }),
        ),
    });

  const actions: ReactNode[] = [];
  if (props.canManage) {
    if (server.signIn === "signed-in") {
      actions.push(
        <RowAction
          key="sign-out"
          label={gt`Sign out`}
          accessibilityLabel={gt`Sign out of ${{ server: server.name }}`}
          disabled={busy}
          onPress={() =>
            void run(() =>
              signOut({ environmentId: props.environmentId, input: { server: server.name } }),
            )
          }
        />,
      );
    } else if (group === "needs-sign-in") {
      actions.push(
        <RowAction
          key="sign-in"
          label={gt`Sign in`}
          accessibilityLabel={gt`Sign in to ${{ server: server.name }}`}
          disabled={!offersSignIn}
          onPress={props.onSignIn}
        />,
      );
    } else if (note?.kind === "unreachable") {
      actions.push(
        <RowAction
          key="recheck"
          label={props.isRefreshing ? gt`Checking…` : gt`Check again`}
          accessibilityLabel={gt`Check ${{ server: server.name }} again`}
          disabled={props.isRefreshing}
          onPress={props.onRecheck}
        />,
      );
    }
    if (config !== undefined && config.enabled === false) {
      actions.push(
        <RowAction
          key="turn-on"
          label={gt({ context: "lets agents load an MCP server again" })`Turn on`}
          accessibilityLabel={gt`Turn ${{ server: server.name }} back on for agents in Supaterm`}
          disabled={busy || !props.canEdit}
          onPress={() =>
            void run(() =>
              save({
                environmentId: props.environmentId,
                input: { patch: { mcpServers: { [server.name]: { ...config, enabled: true } } } },
              }),
            )
          }
        />,
      );
    }
    if (config !== undefined) {
      actions.push(
        <RowAction
          key="remove"
          label={gt`Remove`}
          accessibilityLabel={gt`Remove ${{ server: server.name }} from Supaterm`}
          tone="danger"
          disabled={busy || !props.canEdit}
          onPress={remove}
        />,
      );
    }
  }

  return (
    <ToolRow
      title={server.name}
      startup={props.startup(server.name, config)}
      dimmed={server.unavailable === "turned-off"}
      detail={server.summary}
      mono
      status={group === "other" ? undefined : m(MCP_SERVER_GROUP_LABELS[group])}
      note={copy === null ? undefined : `${m(copy.label)} · ${m(copy.detail)}`}
      locked={props.lockedReason}
      separated={props.separated}
      actions={actions.length > 0 ? actions : undefined}
    />
  );
}

function DisabledAgentServerSection(props: {
  readonly environmentId: SettingsTarget["environmentId"];
  readonly title: string;
  readonly names: ReadonlyArray<string>;
  readonly canSwitch: boolean;
  readonly disabledReason: string | undefined;
}) {
  const gt = useGT();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const alertFailure = useFailureAlert();
  if (props.names.length === 0) return null;
  return (
    <SettingsSection
      title={props.title}
      {...(props.disabledReason === undefined ? {} : { footer: props.disabledReason })}
    >
      {props.names.map((name, index) => (
        <ToolRow
          key={name}
          title={name}
          dimmed
          separated={index > 0}
          actions={
            <RowAction
              label={gt({ context: "lets agents load an MCP server again" })`Turn on`}
              accessibilityLabel={gt`Turn ${{ server: name }} back on for agents in Supaterm`}
              disabled={!props.canSwitch}
              onPress={() =>
                void updateSettings({
                  environmentId: props.environmentId,
                  input: { patch: { setAgentMcpServerOff: { name, off: false } } },
                }).then(alertFailure)
              }
            />
          }
        />
      ))}
    </SettingsSection>
  );
}

/** The commands here only log a failure, so the user hears about it this way. */
function useFailureAlert() {
  const gt = useGT();
  const m = useMessages();
  return (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      gt`The settings could not be saved.`,
      errorDisplayMessage(squashAtomCommandFailure(result), m) ??
        gt`The environment request failed.`,
    );
  };
}

function ToolRow(props: {
  readonly startup?: ReactNode;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly mono?: boolean;
  readonly note?: string | undefined;
  readonly status?: string | undefined;
  readonly locked?: string | undefined;
  readonly dimmed?: boolean;
  readonly separated?: boolean;
  readonly actions?: ReactNode;
}) {
  return (
    <View
      className={`min-h-14 gap-2 px-4 py-3 ${props.separated ? "border-t border-border-subtle" : ""}`}
    >
      <View className="flex-row items-center gap-3">
        <Text
          textRole="body"
          numberOfLines={1}
          className={`flex-1 ${props.dimmed ? "text-foreground-muted" : "text-foreground"}`}
        >
          {props.title}
        </Text>
        {props.status === undefined ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {props.status}
          </Text>
        )}
      </View>
      {props.detail === undefined ? null : (
        <Text
          textRole="footnote"
          numberOfLines={2}
          className={`text-foreground-muted ${props.mono ? "font-mono" : ""}`}
        >
          {props.detail}
        </Text>
      )}
      {props.note === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.note}
        </Text>
      )}
      {props.locked === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.locked}
        </Text>
      )}
      {props.startup}
      {props.actions === undefined ? null : (
        <View className="flex-row flex-wrap justify-end gap-1">{props.actions}</View>
      )}
    </View>
  );
}

function RowAction(props: {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly tone?: "danger";
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: props.disabled === true }}
      className="min-h-[44px] justify-center px-3 active:opacity-60 disabled:opacity-45"
      disabled={props.disabled === true}
      onPress={props.onPress}
    >
      <Text
        className={`text-sm font-supaterm-medium ${props.tone === "danger" ? "text-danger-foreground" : "text-primary-text"}`}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}
