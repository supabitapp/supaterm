import {
  classifyMcpServerGroup,
  configOf,
  groupMcpServers,
  hasMcpGateway,
  MCP_SERVER_GROUP_LABELS,
  mcpServerNote,
  mcpServerNoteCopy,
  mcpServerStartup,
  offersMcpSignIn,
  projectMcpServerConfigs,
} from "@supaterm/client-runtime/tools-settings";
import type { McpServerFormMode } from "@supaterm/client-runtime/mcp-server-form";
import type { AtomCommandResult } from "@supaterm/client-runtime/state/runtime";
import {
  isManagedSettingPath,
  type EnvironmentId,
  type McpGatewayServer,
  type McpServerConfig,
  type ProjectId,
} from "@supaterm/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { RowAction, RowActions, type RowActionItem } from "../../components/ui/RowActions";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { McpSignInSheet, type McpSignInTarget } from "../threads/McpSignInSheet";
import { SettingsNote } from "./components/SettingsNote";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsSection } from "./components/SettingsSection";
import { McpServerNotices, useMcpServerSettings } from "./McpServerNotices";
import { StatusRow, ToolRow, useFailureAlert, useRemoveMcpServer } from "./McpServerRows";
import { McpServerSheet } from "./McpServerSheet";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

/**
 * Settings → Tools, as on web: each environment's own MCP servers with the sign-ins Supaterm holds
 * for them, and the servers its agents couldn't start. With a project selected, the servers that
 * project adds come first.
 */
export function SettingsToolsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { selectedTargets } = useSettingsEnvironmentFilter();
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
        {selectedTargets.length === 0 ? (
          <SettingsNote>{gt`Use the filter above to select a connected environment.`}</SettingsNote>
        ) : targets.length === 0 ? (
          <SettingsSection
            footer={gt`The MCP gateway is off. Turn it on in Labs to use sign-ins here.`}
          >
            <SettingsRow label={gt`MCP gateway`} target="SettingsThreads" />
          </SettingsSection>
        ) : (
          targets.map((target) => <EnvironmentTools key={target.environmentId} target={target} />)
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function EnvironmentTools({ target }: { readonly target: SettingsTarget }) {
  const gt = useGT();
  const scope = useMcpServerSettings(target);
  const {
    environmentId,
    settings,
    policy,
    projects,
    canManage,
    canWriteSettings,
    canEdit,
    writeDisabledReason,
    editDisabledReason,
    managed,
    titled,
  } = scope;
  // One at a time: iOS drops a sheet opened over another.
  const [sheet, setSheet] = useState<
    { readonly form: McpServerFormMode } | { readonly signIn: McpSignInTarget } | null
  >(null);
  // A server just added at an address signs in as soon as its row shows it offers one.
  const [signInNext, setSignInNext] = useState<string | null>(null);
  const servers = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({ environmentId, input: {} }),
  );
  const added =
    signInNext === null
      ? undefined
      : servers.data?.servers.find((server) => server.name === signInNext);
  if (added !== undefined) {
    setSignInNext(null);
    if (canManage && offersMcpSignIn(added)) {
      setSheet({ signIn: { gateway: true, server: added.name } });
    }
  }
  const openForm = (form: McpServerFormMode) => {
    setSignInNext(null);
    setSheet({ form });
  };
  const signIn = (target: McpSignInTarget) => {
    setSignInNext(null);
    setSheet({ signIn: target });
  };
  const lockedReason = (name: string) =>
    isManagedSettingPath(policy, `mcpServers.${name}`) ? managed : undefined;
  const addLockedReason = policy?.lockedSettings.includes("mcpServers") ? managed : undefined;
  const update = useAtomCommand(serverEnvironment.updateSettings);
  const alertFailure = useFailureAlert();
  const startup = (name: string, server: McpServerConfig | undefined) => {
    const state = mcpServerStartup(settings, policy, name, server);
    if (!canManage || !state) return null;
    const label = gt`Start with every Claude session`;
    return (
      <View className="min-h-[44px] flex-row items-center gap-3 android:min-h-[48px]">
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

  return (
    <>
      <McpServerNotices scope={scope} onSignIn={signIn} />
      {projects.map((project) => {
        const configs = projectMcpServerConfigs(settings, project.id);
        return Object.keys(configs).length === 0 ? null : (
          <McpServerSection
            key={project.id}
            environmentId={environmentId}
            project={project}
            title={titled(gt`This project's servers`)}
            description={[
              gt`Only agents working in this project get these.`,
              ...(projects.length > 1 ? [project.workspaceRoot] : []),
            ].join("\n")}
            configs={configs}
            canManage={canManage}
            canEdit={canManage && canWriteSettings}
            editDisabledReason={writeDisabledReason}
            lockedReason={lockedReason}
            onSignIn={signIn}
          />
        );
      })}
      <McpServerSection
        environmentId={environmentId}
        title={titled(gt`MCP servers`)}
        configs={settings.mcpServers}
        startup={startup}
        canManage={canManage}
        canEdit={canEdit}
        editDisabledReason={editDisabledReason}
        lockedReason={lockedReason}
        onSignIn={signIn}
        onEdit={(name, config) => openForm({ kind: "edit", name, config })}
        {...(canManage
          ? {
              add: {
                disabled: !canEdit || addLockedReason !== undefined,
                lockedReason: addLockedReason,
                onPress: () => openForm({ kind: "add" }),
              },
            }
          : {})}
      />
      {sheet === null ? null : "form" in sheet ? (
        <McpServerSheet
          environmentId={environmentId}
          mode={sheet.form}
          onAdded={(name, config) => {
            if (config.transport.type === "http") setSignInNext(name);
          }}
          onClose={() => setSheet(null)}
        />
      ) : (
        <McpSignInSheet
          environmentId={environmentId}
          target={sheet.signIn}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  );
}

function McpServerSection(props: {
  readonly environmentId: EnvironmentId;
  /** Set for one project's own servers; the environment's otherwise. */
  readonly project?: { readonly id: ProjectId; readonly workspaceRoot: string };
  readonly title: string;
  readonly description?: string;
  readonly startup?: (name: string, server: McpServerConfig | undefined) => ReactNode;
  readonly configs: Readonly<Record<string, McpServerConfig>>;
  readonly canManage: boolean;
  readonly canEdit: boolean;
  readonly editDisabledReason: string | undefined;
  readonly lockedReason: (name: string) => string | undefined;
  readonly onSignIn: (target: McpSignInTarget) => void;
  /** Absent where servers can't be edited, as for a project's own. */
  readonly onEdit?: (name: string, config: McpServerConfig) => void;
  readonly add?: {
    readonly disabled: boolean;
    readonly lockedReason: string | undefined;
    readonly onPress: () => void;
  };
}) {
  const gt = useGT();
  const m = useMessages();
  const { project, add, canManage, onSignIn } = props;
  const projectId = project?.id;
  const query = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({
      environmentId: props.environmentId,
      input: projectId === undefined ? {} : { projectId },
    }),
  );
  // An older server ignores the project and lists the environment's servers, shown below anyway.
  if (
    projectId !== undefined &&
    query.data !== null &&
    (query.data.projectId !== projectId || query.data.servers.length === 0)
  ) {
    return null;
  }
  const notices = [props.description, props.editDisabledReason, add?.lockedReason].filter(
    (notice) => notice !== undefined,
  );
  const footer = notices.length > 0 ? { footer: notices.join("\n") } : {};
  const addSection =
    add === undefined ? null : (
      <SettingsSection {...footer}>
        <ListActionRow
          icon="plus"
          label={gt`Add server`}
          disabled={add.disabled}
          onPress={add.onPress}
        />
      </SettingsSection>
    );
  const listFooter = add === undefined ? footer : {};

  if (query.data === null || query.data.servers.length === 0) {
    const emptyFooter =
      query.data === null
        ? listFooter
        : {
            footer: [
              canManage
                ? gt`Add MCP servers here to be shared across agents.`
                : gt`No MCP servers configured on this environment.`,
              ...(add === undefined ? notices : []),
            ].join("\n"),
          };
    return (
      <View className="gap-6">
        <SettingsSection title={props.title} {...emptyFooter}>
          {query.data !== null ? null : query.error === null ? (
            <StatusRow>
              <AppActivityIndicator size="small" />
              <Text textRole="body" className="flex-1 text-foreground-muted">
                {gt`Checking your MCP servers…`}
              </Text>
            </StatusRow>
          ) : (
            <ToolRow
              title={gt`Couldn't check your MCP servers`}
              detail={query.error}
              trailing={<RowAction label={gt`Try again`} onPress={() => query.refresh()} />}
            />
          )}
        </SettingsSection>
        {addSection}
      </View>
    );
  }
  const groups = groupMcpServers(query.data.servers);
  const labelled = groups.some(({ group }) => group !== "other");
  return (
    <View className="gap-6">
      {groups.map(({ group, servers }, index) => {
        const label = m(MCP_SERVER_GROUP_LABELS[group]);
        return (
          <SettingsSection
            key={group}
            separated
            title={!labelled ? props.title : index === 0 ? `${props.title} · ${label}` : label}
            {...(index === groups.length - 1 ? listFooter : {})}
          >
            {servers.map((server) => {
              const config = configOf(props.configs, server.name);
              const lockedReason = props.lockedReason(server.name);
              return (
                <McpServerRow
                  key={server.name}
                  environmentId={props.environmentId}
                  project={project}
                  server={server}
                  config={config}
                  startup={props.startup?.(server.name, config)}
                  canManage={canManage}
                  canEdit={props.canEdit && lockedReason === undefined}
                  lockedReason={lockedReason}
                  isRefreshing={query.isPending}
                  onSignIn={() =>
                    onSignIn({
                      gateway: true,
                      server: server.name,
                      ...(projectId === undefined ? {} : { projectId }),
                    })
                  }
                  onEdit={props.onEdit}
                  onRecheck={() => query.refresh()}
                />
              );
            })}
          </SettingsSection>
        );
      })}
      {addSection}
    </View>
  );
}

function McpServerRow(props: {
  readonly environmentId: EnvironmentId;
  /** The project whose own server this is; one of the environment's otherwise. */
  readonly project: { readonly id: ProjectId; readonly workspaceRoot: string } | undefined;
  readonly server: McpGatewayServer;
  readonly startup: ReactNode;
  readonly config: McpServerConfig | undefined;
  readonly canManage: boolean;
  readonly canEdit: boolean;
  readonly lockedReason: string | undefined;
  readonly isRefreshing: boolean;
  readonly onSignIn: () => void;
  readonly onEdit: ((name: string, config: McpServerConfig) => void) | undefined;
  readonly onRecheck: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { server, config, project, onEdit } = props;
  const { removing, remove } = useRemoveMcpServer(props.environmentId);
  const signOut = useAtomCommand(serverEnvironment.mcpGatewaySignOut);
  const save = useAtomCommand(serverEnvironment.updateSettings);
  const [running, setRunning] = useState(false);
  const busy = running || removing;
  const note = mcpServerNote(server, config);
  const alertFailure = useFailureAlert();
  const run = async (action: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    setRunning(true);
    alertFailure(await action());
    setRunning(false);
  };

  const actions: RowActionItem[] = [];
  if (props.canManage) {
    if (server.signIn === "signed-in") {
      actions.push({
        id: "sign-out",
        label: gt`Sign out`,
        accessibilityLabel: gt`Sign out of ${{ server: server.name }}`,
        disabled: busy,
        onPress: () =>
          void run(() =>
            signOut({
              environmentId: props.environmentId,
              input: {
                server: server.name,
                ...(project === undefined ? {} : { projectId: project.id }),
              },
            }),
          ),
      });
    } else if (classifyMcpServerGroup(server) === "needs-sign-in") {
      actions.push({
        id: "sign-in",
        label: gt`Sign in`,
        accessibilityLabel: gt`Sign in to ${{ server: server.name }}`,
        disabled: !offersMcpSignIn(server),
        onPress: props.onSignIn,
        primary: true,
      });
    } else if (note?.kind === "unreachable") {
      actions.push({
        id: "recheck",
        label: props.isRefreshing ? gt`Checking…` : gt`Check again`,
        accessibilityLabel: gt`Check ${{ server: server.name }} again`,
        disabled: props.isRefreshing,
        onPress: props.onRecheck,
        primary: true,
      });
    }
    if (onEdit && config !== undefined) {
      const enabled = !config.enabled;
      actions.push({
        id: "switch",
        label: enabled
          ? gt({ context: "lets agents load an MCP server again" })`Turn on`
          : gt`Turn off`,
        accessibilityLabel: enabled
          ? gt`Turn ${{ server: server.name }} back on for agents in Supaterm`
          : gt`Turn off ${{ server: server.name }} for agents in Supaterm`,
        disabled: busy || !props.canEdit,
        onPress: () =>
          void run(() =>
            save({
              environmentId: props.environmentId,
              input: { patch: { mcpServers: { [server.name]: { ...config, enabled } } } },
            }),
          ),
        primary: enabled,
      });
    }
    if (config !== undefined) {
      actions.push({
        id: "remove",
        label: gt`Remove`,
        accessibilityLabel: gt`Remove ${{ server: server.name }} from Supaterm`,
        destructive: true,
        disabled: busy || !props.canEdit,
        onPress: () =>
          remove(
            server.name,
            {
              transport: config.transport,
              ...(project === undefined ? {} : { projectId: project.id }),
            },
            project?.workspaceRoot,
          ),
      });
    }
  }

  return (
    <ToolRow
      title={server.name}
      startup={props.startup}
      dimmed={server.unavailable === "turned-off"}
      detail={server.summary}
      mono
      note={note === null ? undefined : m(mcpServerNoteCopy(note, project !== undefined).detail)}
      locked={props.lockedReason}
      {...(onEdit && config !== undefined && props.canEdit && !busy
        ? {
            press: {
              label: gt`Edit ${{ server: server.name }}`,
              onPress: () => onEdit(server.name, config),
            },
          }
        : {})}
      trailing={
        actions.length > 0 ? (
          <RowActions name={server.name} actions={actions} menuOnly={onEdit !== undefined} />
        ) : undefined
      }
    />
  );
}
