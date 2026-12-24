import {
  AuthSettingsWriteScope,
  codexMcpToolApprovalKey,
  isManagedSettingPath,
  type EnvironmentId,
  type McpGatewayServer,
  type McpServerConfig,
  type ProjectId,
} from "@supaterm/contracts";
import { useEnvironmentScope } from "~/state/session";
import {
  SUPATERM_TOOLS_TITLE,
  alwaysAllowedCount,
} from "@supaterm/client-runtime/state/shared-settings";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { useAtomValue } from "@effect/atom-react";
import { Navigate, useLocation } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { BuildingIcon, PlusIcon } from "@supaterm/icons";
import { type ReactNode, useEffect, useState } from "react";

import { cn } from "../../lib/utils";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { useManagedPolicy } from "../../state/managedPolicy";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironments } from "../../state/environments";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { useMcpSignInDialog } from "../chat/McpSignInDialog";
import { McpServerIcon } from "../McpServerIcon";
import { Button } from "../ui/button";
import { SettingsSwitch } from "./SettingsSwitch";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { EditControl, McpServerActions, useMcpServerSettings } from "./McpServerNotices";
import { useMcpServerDialog } from "./McpServerDialog";
import {
  SettingsEmptyRow,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  classifyMcpServerGroup,
  configOf,
  hasMcpGateway,
  MCP_SERVER_GROUP_LABELS,
  sortMcpServers,
  mcpServerNote,
  mcpServerNoteCopy,
  mcpServerStartup,
  offersMcpSignIn,
  projectMcpServerConfigs,
  type McpServerNote,
  type McpServerNoteTone,
} from "@supaterm/client-runtime/tools-settings";

const SERVER_ROW =
  "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 first:rounded-t-xl last:rounded-b-xl";

export function ToolsSettingsPanel() {
  const gt = useGT();
  const { environment } = useSettingsScope();
  const { environments } = useEnvironments();
  const hash = useLocation({ select: (location) => location.hash });
  if (!environment?.serverConfig) return null;
  if (!hasMcpGateway(environment)) {
    const eligible = environments.filter(hasMcpGateway);
    if (eligible.length === 0) {
      if (!environment.serverConfig.environment.capabilities.agentMcpServerUpdates) {
        return <Navigate to="/settings/general" replace />;
      }
      return (
        <Navigate
          to="/settings/labs"
          search={{ machine: environment.environmentId }}
          hash="mcp-gateway-beta"
          replace
        />
      );
    }
    return (
      <SettingsScopeNotice
        target="environment"
        targetId={hash}
        eligibleEnvironmentIds={eligible.map((entry) => entry.environmentId)}
      >
        {gt`Choose an environment with the MCP gateway turned on.`}
      </SettingsScopeNotice>
    );
  }
  return (
    <ToolsSections key={environment.environmentId} environmentId={environment.environmentId} />
  );
}

function ToolsSections({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const {
    notices,
    settings,
    projects,
    configs,
    rememberedApprovals,
    checkouts,
    canManage,
    canWriteSettings,
    canEdit,
    canChange,
    writeDisabledReason,
    editDisabledReason,
    policy,
    managed,
  } = useMcpServerSettings(environmentId);
  const names = new Set(Object.keys(configs));
  // A server just added at an address signs in as soon as its row shows it offers one.
  const [signInNext, setSignInNext] = useState<string | null>(null);
  const servers = useMcpServerDialog({
    environmentId,
    names,
    onAdded: (name, config) => {
      if (config.transport.type === "http") setSignInNext(name);
    },
  });
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const lockedReason = (name: string) =>
    isManagedSettingPath(policy, `mcpServers.${name}`) ? managed : undefined;
  const addLockedReason = policy?.lockedSettings.includes("mcpServers") ? managed : undefined;

  return (
    <SettingsPageContainer>
      {notices}
      {projects.map((project) => {
        const own = projectMcpServerConfigs(settings, project.id);
        if (settings === null || Object.keys(own).length === 0) return null;
        return (
          <McpServerRows
            key={project.id}
            environmentId={environmentId}
            project={project}
            configs={own}
            canManage={canManage}
            canEdit={canChange}
            editDisabledReason={writeDisabledReason}
            lockedReason={lockedReason}
            sectionId={`project-mcp-servers-${project.id}`}
            title={gt`This project's servers`}
            description={
              <>
                <T>Only agents working in this project get these.</T>
                {projects.length > 1 ? (
                  <span className="block truncate font-mono text-xs">{project.workspaceRoot}</span>
                ) : null}
              </>
            }
          />
        );
      })}
      <McpServerRows
        environmentId={environmentId}
        configs={configs}
        canManage={canManage}
        canEdit={canEdit}
        editDisabledReason={editDisabledReason}
        lockedReason={lockedReason}
        onEdit={servers.edit}
        signInNext={signInNext}
        onSignInNextHandled={() => setSignInNext(null)}
        sectionId="mcp-servers"
        title={gt`MCP servers`}
        headerAction={
          canManage ? (
            <AddServerButton
              variant="outline"
              lockedReason={addLockedReason}
              disabledReason={editDisabledReason}
              disabled={!canEdit}
              onAdd={servers.add}
            />
          ) : null
        }
        emptyAction={
          canManage ? (
            <AddServerButton
              variant="default"
              lockedReason={addLockedReason}
              disabledReason={editDisabledReason}
              disabled={!canEdit}
              onAdd={servers.add}
            />
          ) : null
        }
      />
      {rememberedApprovals.length > 0 ? (
        <FoldedSettingsSection
          id="remembered-tool-approvals"
          title={m(SUPATERM_TOOLS_TITLE)}
          summary={m(alwaysAllowedCount(rememberedApprovals.length))}
        >
          {rememberedApprovals.map((approval) => {
            const checkout = checkouts.get(approval.projectId)?.label ?? approval.projectId;
            const provider =
              settings?.providerInstances[approval.instanceId]?.displayName ??
              (approval.instanceId === "codex" ? "Codex" : approval.instanceId);
            const detail = [checkout, provider].join(" · ");
            return (
              <SettingsRow
                key={codexMcpToolApprovalKey(approval)}
                title={approval.tool}
                description={detail}
                control={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canWriteSettings}
                    aria-label={`${gt`Revoke approval for ${{ tool: approval.tool }}`} · ${detail}`}
                    onClick={() =>
                      void updateSettings({
                        environmentId,
                        input: { patch: { revokeCodexMcpToolApprovals: [approval] } },
                      })
                    }
                  >
                    <T>Revoke</T>
                  </Button>
                }
              />
            );
          })}
          <div className="flex justify-end px-3 py-2 sm:px-4">
            <Button
              variant="ghost"
              size="sm"
              disabled={!canWriteSettings}
              onClick={() =>
                void updateSettings({
                  environmentId,
                  input: { patch: { revokeCodexMcpToolApprovals: rememberedApprovals } },
                })
              }
            >
              <T>Reset all</T>
            </Button>
          </div>
        </FoldedSettingsSection>
      ) : null}
      {servers.dialog}
    </SettingsPageContainer>
  );
}

function AddServerButton({
  variant,
  lockedReason,
  disabledReason,
  disabled,
  onAdd,
}: {
  readonly variant: "outline" | "default";
  readonly lockedReason: string | undefined;
  readonly disabledReason: string | undefined;
  readonly disabled: boolean;
  readonly onAdd: () => void;
}) {
  return (
    <EditControl lockedReason={lockedReason} disabledReason={disabledReason}>
      <Button size="sm" variant={variant} disabled={disabled} onClick={onAdd}>
        <PlusIcon aria-hidden />
        <T>Add server</T>
      </Button>
    </EditControl>
  );
}

function ServerStartup({
  server,
  environmentId,
  name,
  disabled,
}: {
  environmentId: EnvironmentId;
  name: string;
  disabled: boolean;
  server: McpServerConfig | undefined;
}) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.updateSettings);
  const policy = useManagedPolicy(environmentId);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const startup = mcpServerStartup(settings, policy, name, server);
  if (!startup) return null;
  return (
    <label className="mt-1 flex w-fit items-center gap-2 text-xs text-muted-foreground">
      <SettingsSwitch
        size="sm"
        disabled={disabled || !canWriteSettings || startup.disabled}
        checked={startup.value}
        onCheckedChange={(eager) =>
          void update({
            environmentId,
            input: { patch: { setMcpServerEager: { name, eager } } },
          })
        }
      />
      <T>Start with every Claude session</T>
    </label>
  );
}

function McpServerRows({
  environmentId,
  project,
  configs,
  canManage,
  canEdit,
  editDisabledReason,
  lockedReason,
  onEdit,
  signInNext = null,
  onSignInNextHandled,
  sectionId,
  title,
  description,
  headerAction,
  emptyAction,
}: {
  readonly environmentId: EnvironmentId;
  /** Set for one project's own servers; the environment's otherwise. */
  readonly project?: { id: ProjectId; workspaceRoot: string };
  readonly configs: Readonly<Record<string, McpServerConfig>>;
  readonly canManage: boolean;
  readonly canEdit: boolean;
  readonly editDisabledReason: string | undefined;
  /** Why an administrator's policy keeps this server as it is, if it does. */
  readonly lockedReason: (name: string) => string | undefined;
  /** Absent where servers can't be edited, as for a project's own. */
  readonly onEdit?: (name: string, config: McpServerConfig) => void;
  readonly signInNext?: string | null;
  readonly onSignInNextHandled?: () => void;
  readonly sectionId: string;
  readonly title: string;
  readonly description?: ReactNode;
  readonly headerAction?: ReactNode;
  /** Replaces the header action while the list is empty, so the empty row carries the way in. */
  readonly emptyAction?: ReactNode;
}) {
  const m = useMessages();
  const projectId = project?.id;
  const query = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({
      environmentId,
      input: projectId === undefined ? {} : { projectId },
    }),
    m,
  );
  if (projectId !== undefined && query.data !== null) {
    // An older server ignores the project and lists the environment's servers, shown below anyway.
    if (query.data.projectId !== projectId || query.data.servers.length === 0) return null;
  }
  const section = (rows: ReactNode, action = headerAction) => (
    <SettingsSection id={sectionId} title={title} description={description} headerAction={action}>
      {rows}
    </SettingsSection>
  );
  const notice =
    editDisabledReason === undefined ? null : (
      <p className="px-4 py-2 text-xs text-muted-foreground first:rounded-t-xl">
        {editDisabledReason}
      </p>
    );
  if (query.data === null) {
    return section(
      <>
        {notice}
        {query.error === null ? (
          <SettingsRow
            title={
              <span className="inline-flex items-center gap-2">
                <Spinner size="sm" tone="muted" />
                <T>Checking your MCP servers…</T>
              </span>
            }
            role="status"
            aria-live="polite"
            aria-busy="true"
          />
        ) : (
          <SettingsRow
            title={<T>Couldn't check your MCP servers</T>}
            description={<span role="alert">{query.error}</span>}
            control={
              <Button variant="outline" size="sm" onClick={() => query.refresh()}>
                <T>Try again</T>
              </Button>
            }
          />
        )}
      </>,
    );
  }
  if (query.data.servers.length === 0) {
    return section(
      <>
        {notice}
        <SettingsEmptyRow
          title={<T>No MCP servers</T>}
          description={
            canManage ? (
              <T>Add MCP servers here to be shared across agents.</T>
            ) : (
              <T>No MCP servers configured on this environment.</T>
            )
          }
          action={emptyAction}
        />
      </>,
      emptyAction ? null : headerAction,
    );
  }

  const servers = sortMcpServers(query.data.servers);
  return section(
    <>
      {notice}
      <div className="@container/servers divide-y divide-border/50">
        {servers.map((server) => (
          <McpGatewayServerRow
            key={`server:${server.name}`}
            environmentId={environmentId}
            project={project}
            server={server}
            config={configOf(configs, server.name)}
            canManage={canManage}
            canEdit={canEdit}
            isRefreshing={query.isPending}
            lockedReason={lockedReason(server.name)}
            editDisabledReason={editDisabledReason}
            onEdit={onEdit}
            signInNext={signInNext === server.name}
            onSignInNextHandled={onSignInNextHandled}
            onRecheck={() => query.refresh()}
          />
        ))}
      </div>
    </>,
  );
}

function McpGatewayServerRow({
  environmentId,
  project,
  server,
  config,
  canManage,
  canEdit,
  isRefreshing,
  lockedReason,
  editDisabledReason,
  onEdit,
  signInNext,
  onSignInNextHandled,
  onRecheck,
}: {
  readonly environmentId: EnvironmentId;
  /** The project whose own server this is; one of the environment's otherwise. */
  readonly project: { id: ProjectId; workspaceRoot: string } | undefined;
  readonly server: McpGatewayServer;
  readonly config: McpServerConfig | undefined;
  readonly canManage: boolean;
  readonly canEdit: boolean;
  readonly isRefreshing: boolean;
  /** Its settings are locked: no Edit or Remove, since Remove signs out before saving. */
  readonly lockedReason: string | undefined;
  readonly editDisabledReason: string | undefined;
  readonly onEdit: ((name: string, config: McpServerConfig) => void) | undefined;
  /** It was just added: start its sign-in if it offers one. */
  readonly signInNext: boolean;
  readonly onSignInNextHandled: (() => void) | undefined;
  readonly onRecheck: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const start = useAtomCommand(serverEnvironment.mcpGatewaySignInStart, { reportFailure: false });
  const complete = useAtomCommand(serverEnvironment.mcpGatewaySignInComplete, {
    reportFailure: false,
  });
  const signOut = useAtomCommand(serverEnvironment.mcpGatewaySignOut, { reportFailure: false });
  const save = useAtomCommand(serverEnvironment.updateSettings);
  const [signingOut, setSigningOut] = useState(false);
  const projectId = project?.id;
  const input = { server: server.name, ...(projectId === undefined ? {} : { projectId }) };
  const { begin, dialog } = useMcpSignInDialog({
    server: server.name,
    start: async () => {
      const result = await start({ environmentId, input });
      return result._tag === "Failure"
        ? { ok: false, message: formatEnvironmentQueryError(result.cause, m) }
        : { ok: true, value: result.value.authorizationUrl };
    },
    complete: async (callbackUrl) => {
      const result = await complete({ environmentId, input: { ...input, callbackUrl } });
      return result._tag === "Failure"
        ? { ok: false, message: formatEnvironmentQueryError(result.cause, m) }
        : { ok: true, value: result.value };
    },
  });
  const leave = async () => {
    setSigningOut(true);
    const result = await signOut({ environmentId, input });
    setSigningOut(false);
    toastManager.add(
      result._tag === "Failure"
        ? {
            type: "error",
            title: gt`Couldn't sign out of ${{ server: server.name }}`,
            description: formatEnvironmentQueryError(result.cause, m),
          }
        : { type: "success", title: gt`Signed out of ${{ server: server.name }}` },
    );
  };
  const group = classifyMcpServerGroup(server);
  const offersSignIn = offersMcpSignIn(server);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the sign-in a save asked for starts once the environment reports the new server's status
  useEffect(() => {
    if (!signInNext) return;
    onSignInNextHandled?.();
    if (offersSignIn && canManage) void begin();
  }, [signInNext, offersSignIn, canManage, begin, onSignInNextHandled]);

  const note = mcpServerNote(server, config);
  const noteBadge =
    note === null ? null : <McpServerNoteBadge note={note} project={projectId !== undefined} />;
  const turnedOff = server.unavailable === "turned-off";

  const signInControl =
    server.signIn === "signed-in" ? (
      <Button
        variant="outline"
        size="sm"
        disabled={signingOut}
        aria-busy={signingOut}
        aria-label={gt`Sign out of ${{ server: server.name }}`}
        onClick={() => void leave()}
      >
        {signingOut ? <T>Signing out…</T> : <T>Sign out</T>}
      </Button>
    ) : group === "needs-sign-in" ? (
      <Button
        variant="outline"
        size="sm"
        disabled={!offersSignIn}
        aria-label={gt`Sign in to ${{ server: server.name }}`}
        onClick={() => void begin()}
      >
        <T>Sign in</T>
      </Button>
    ) : note?.kind === "unreachable" ? (
      <Button
        variant="outline"
        size="sm"
        disabled={isRefreshing}
        aria-busy={isRefreshing}
        aria-label={gt`Check ${{ server: server.name }} again`}
        onClick={onRecheck}
      >
        {isRefreshing ? <T>Checking…</T> : <T>Check again</T>}
      </Button>
    ) : null;

  const actions = !canManage ? null : (
    <div className="flex flex-wrap items-center justify-end gap-3 @max-[26rem]/servers:justify-start @max-[26rem]/servers:ps-12">
      {signInControl}
      {config === undefined ? (
        <span aria-hidden className="inline-block size-8 shrink-0 sm:size-7" />
      ) : (
        <EditControl lockedReason={lockedReason} disabledReason={editDisabledReason}>
          {onEdit && (
            <SettingsSwitch
              checked={config.enabled}
              disabled={!canEdit || lockedReason !== undefined}
              aria-label={
                config.enabled
                  ? gt`Turn off ${{ server: server.name }} for agents in Supaterm`
                  : gt`Turn ${{ server: server.name }} back on for agents in Supaterm`
              }
              onCheckedChange={(enabled) =>
                void save({
                  environmentId,
                  input: {
                    patch: {
                      mcpServers: { [server.name]: { ...config, enabled } },
                    },
                  },
                })
              }
            />
          )}
          <McpServerActions
            environmentId={environmentId}
            name={server.name}
            source={{
              transport: config.transport,
              ...(project === undefined ? {} : { projectId: project.id }),
            }}
            projectLabel={project?.workspaceRoot}
            disabled={!canEdit || lockedReason !== undefined}
            onEdit={onEdit && (() => onEdit(server.name, config))}
          />
        </EditControl>
      )}
    </div>
  );

  return (
    <>
      <div className={cn(SERVER_ROW, "@max-[26rem]/servers:grid-cols-1")}>
        <McpServerTitle
          name={server.name}
          icon={server.icon}
          command={config?.transport.type === "stdio"}
          dimmed={turnedOff}
          detail={
            <>
              <ServerAddressText summary={server.summary} />
              {canManage && project === undefined ? (
                <ServerStartup
                  server={config}
                  environmentId={environmentId}
                  name={server.name}
                  disabled={!canEdit || lockedReason !== undefined}
                />
              ) : null}
            </>
          }
        >
          {group !== "other" && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                aria-hidden
                className={cn(
                  "size-1.5 rounded-full",
                  group === "signed-in" ? "bg-success" : "bg-warning",
                )}
              />
              {m(MCP_SERVER_GROUP_LABELS[group])}
            </span>
          )}
          {noteBadge}
          {lockedReason === undefined ? null : (
            <SharedTooltipTrigger
              render={
                <span
                  tabIndex={0}
                  role="img"
                  aria-label={lockedReason}
                  className="inline-flex shrink-0 cursor-default items-center rounded-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
              label={lockedReason}
            >
              <BuildingIcon aria-hidden className="size-3.5" />
            </SharedTooltipTrigger>
          )}
        </McpServerTitle>
        {actions}
      </div>
      {dialog}
    </>
  );
}

const NOTE_DOT_CLASSNAME: Readonly<Record<McpServerNoteTone, string>> = {
  ready: "bg-muted-foreground/60",
  muted: "bg-muted-foreground/30",
  warning: "bg-warning",
  error: "bg-destructive",
};

function McpServerNoteBadge({
  note,
  project,
}: {
  readonly note: McpServerNote;
  /** One of a project's own servers, which only that project's agents get. */
  readonly project: boolean;
}) {
  const m = useMessages();
  const copy = mcpServerNoteCopy(note, project);
  const label = m(copy.label);
  const detail = m(copy.detail);
  return (
    <SharedTooltipTrigger
      render={
        <span
          tabIndex={0}
          className="inline-flex max-w-full cursor-default items-center gap-1.5 rounded-xs text-xs leading-5 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
      }
      label={detail}
    >
      <span
        aria-hidden
        className={cn("size-1.5 shrink-0 rounded-full", NOTE_DOT_CLASSNAME[note.tone])}
      />
      <span className="truncate">{label}</span>
    </SharedTooltipTrigger>
  );
}

function ServerAddressText({ summary }: { readonly summary: string }) {
  return (
    <SharedTooltipTrigger
      render={<span className="block truncate font-mono text-xs leading-5 text-muted-foreground" />}
      label={summary}
      align="start"
      variant="code"
    >
      {summary}
    </SharedTooltipTrigger>
  );
}

/** A server's name with its icon: the one it advertises or its site's, else what kind it is. */
function McpServerTitle({
  name,
  icon,
  command,
  dimmed = false,
  children,
  detail,
}: {
  readonly children?: ReactNode;
  readonly detail?: ReactNode;
  readonly name: string;
  readonly icon: string | undefined;
  readonly command: boolean;
  readonly dimmed?: boolean;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background ring-1 ring-border/60">
        <McpServerIcon
          icon={icon}
          command={command}
          className={cn("size-5", dimmed && "opacity-55")}
        />
      </span>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <SharedTooltipTrigger
            render={
              <span
                className={cn(
                  "min-w-0 truncate text-sm leading-5 font-medium",
                  dimmed ? "text-muted-foreground" : "text-foreground",
                )}
              />
            }
            label={name}
            align="start"
          >
            {name}
          </SharedTooltipTrigger>
          {children}
        </div>
        {detail}
      </div>
    </div>
  );
}
