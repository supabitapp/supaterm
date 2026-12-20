import {
  AuthSettingsWriteScope,
  codexMcpToolApprovalKey,
  isManagedSettingPath,
  mcpServerTransportSummary,
  suggestMcpServerName,
  type AgentMcpServer,
  type AgentMcpServerSource,
  type EnvironmentId,
  type McpGatewayServer,
  type McpServerConfig,
  type ProjectId,
} from "@supaterm/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  SUPATERM_TOOLS_TITLE,
  alwaysAllowedCount,
} from "@supaterm/client-runtime/state/shared-settings";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { isSupatermMcpServer } from "@supaterm/shared/agentTools";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  BuildingIcon,
  CheckIcon,
  EllipsisIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "@supaterm/icons";
import { type ReactNode, useEffect, useState } from "react";

import { buildThreadRouteParams } from "../../threadRoutes";
import { cn } from "../../lib/utils";
import { useManagedPolicy } from "../../state/managedPolicy";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { mcpFailuresByEnvironmentAtom } from "../../state/presentation";
import { McpSessionSignIn } from "../chat/McpSignInAction";
import { useMcpSignInDialog } from "../chat/McpSignInDialog";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { ManagedControl } from "../ManagedPolicy";
import { McpServerIcon } from "../McpServerIcon";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button, InlineButton } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SettingsSwitch } from "./SettingsSwitch";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { useMcpServerDialog } from "./McpServerDialog";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  classifyMcpServerGroup,
  configOf,
  formatAgentSourcesCompact,
  formatAgentSourcesDetail,
  gatewayOffImpact,
  groupMcpServers,
  isAgentMcpServerInSupaterm,
  mcpServerNote,
  projectMcpServerConfigs,
  sortAgentMcpServers,
  type McpServerGroup,
  type McpServerNote,
  type McpServerNoteTone,
} from "./toolsSettings.logic";

const SERVER_ROW =
  "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 first:rounded-t-xl last:rounded-b-xl";

/**
 * Settings → Tools: the environment's own MCP servers, which every agent there gets, the sign-ins
 * Supaterm holds for them, and the servers agents load from their own configs, ready to add. With a
 * project selected, the servers that project adds come first.
 */
export function ToolsSettingsPanel() {
  const gt = useGT();
  const { environment } = useSettingsScope();
  if (environment?.serverConfig?.environment.capabilities.agentMcpServerUpdates !== true) {
    return (
      <SettingsPageContainer>
        <SettingsSection id="mcp-servers" title={gt`MCP servers`}>
          {environment?.serverConfig
            ? gt`This environment does not support this setting. Update Supaterm on it.`
            : null}
        </SettingsSection>
      </SettingsPageContainer>
    );
  }
  return (
    <ToolsSections key={environment.environmentId} environmentId={environment.environmentId} />
  );
}

function ToolsSections({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const { scope, groups } = useSettingsScope();
  const navigate = useNavigate();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  // Changing servers and reading other agents' configs both need the providers permission.
  const canManage = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(environmentId),
  );
  const projectScoped = scope.kind === "project" || scope.kind === "checkout";
  const failures =
    useAtomValue(mcpFailuresByEnvironmentAtom)
      .find((entry) => entry.environmentId === environmentId)
      ?.failures.filter(
        ({ projectId }) =>
          !projectScoped ||
          projectId === null ||
          scope.members.some(
            (member) => member.environmentId === environmentId && member.id === projectId,
          ),
      ) ?? [];
  const rememberedApprovals =
    settings?.codexMcpToolApprovals.filter(
      ({ projectId }) =>
        !projectScoped ||
        scope.members.some(
          (member) => member.environmentId === environmentId && member.id === projectId,
        ),
    ) ?? [];
  const checkouts = new Map<ProjectId, { label: string; workspaceRoot: string }>();
  if (failures.length || rememberedApprovals.length) {
    for (const group of groups) {
      const local = group.memberProjects.filter((member) => member.environmentId === environmentId);
      for (const { id, workspaceRoot } of local) {
        checkouts.set(id, {
          label: local.length > 1 ? workspaceRoot : group.displayName,
          workspaceRoot,
        });
      }
    }
  }
  const configs = settings?.mcpServers ?? {};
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
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  // The selected project on this environment: one entry, or one per checkout it has here.
  const projects = projectScoped
    ? scope.members.filter((member) => member.environmentId === environmentId)
    : [];
  const canChange = canManage && canWriteSettings && settings !== null;
  // The environment's servers are environment-wide, like the other settings a project can't change.
  const canEdit = canManage && settings !== null && !projectScoped;
  const writeDisabledReason =
    canManage && !canWriteSettings
      ? gt`This connection lacks permission to change settings on the selected environment.`
      : undefined;
  const editDisabledReason =
    canManage && projectScoped
      ? gt`These servers apply to the whole environment. Select All projects to change them.`
      : undefined;
  const policy = useManagedPolicy(environmentId);
  // A locked server keeps its sign-in too: removing it would sign out, then fail to save.
  const managed = policy && gt`Managed by ${{ organization: policy.organization }}.`;
  const lockedReason = (name: string) =>
    isManagedSettingPath(policy, `mcpServers.${name}`) ? managed : undefined;
  const addLockedReason = policy?.lockedSettings.includes("mcpServers") ? managed : undefined;

  return (
    <SettingsPageContainer>
      {canManage && settings && failures.length > 0 ? (
        <SettingsSection id="mcp-failures" title={gt`Needs attention`}>
          {failures.map(
            ({ name, instanceId, provider, signIn, canDisable, definedBy, projectId }) => {
              const checkout = projectId ? checkouts.get(projectId) : undefined;
              const projectTransport = projectId
                ? settings.projectSettingsOverrides[projectId]?.mcpServers?.[name]?.transport
                : undefined;
              const config = definedBy === "settings" ? configOf(configs, name) : undefined;
              const source = config
                ? { transport: config.transport }
                : definedBy === "project" && projectId && projectTransport
                  ? {
                      projectId,
                      projectLabel: checkout?.workspaceRoot ?? projectId,
                      transport: projectTransport,
                    }
                  : definedBy === "agent" && canDisable && !isSupatermMcpServer(settings, name)
                    ? ("agent" as const)
                    : null;
              const path = definedBy === "agent" ? "disabledAgentMcpServers" : `mcpServers.${name}`;
              const locked = isManagedSettingPath(policy, path) ? managed : undefined;
              return (
                <SettingsRow
                  key={JSON.stringify([instanceId, name, definedBy, projectId])}
                  title={
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
                        <span className="min-w-0 break-all">{name}</span>
                      </span>
                      {projectId ? (
                        <span className="min-w-0 break-all text-xs text-muted-foreground">
                          {checkout?.label ?? projectId}
                        </span>
                      ) : null}
                    </span>
                  }
                  description={
                    signIn ? (
                      <span className="flex flex-wrap gap-x-2">
                        {gt`${{ provider }} needs a sign-in`}
                        <InlineButton
                          onClick={() => {
                            const ref = scopeThreadRef(environmentId, signIn.threadId);
                            void navigate({
                              to: "/$environmentId/$threadId",
                              params: buildThreadRouteParams(ref),
                            });
                          }}
                        >{gt`Open thread`}</InlineButton>
                      </span>
                    ) : (
                      gt`Failed to start in ${{ provider }}`
                    )
                  }
                  control={
                    <div className="flex items-center gap-3">
                      <McpSessionSignIn
                        environmentId={environmentId}
                        server={name}
                        target={signIn}
                      />
                      {source ? (
                        <EditControl
                          lockedReason={locked}
                          disabledReason={
                            definedBy === "settings" ? editDisabledReason : writeDisabledReason
                          }
                        >
                          <McpServerActions
                            environmentId={environmentId}
                            name={name}
                            source={source}
                            disabled={
                              locked !== undefined ||
                              (definedBy === "project"
                                ? !canWriteSettings
                                : !canEdit || (definedBy === "agent" && !canWriteSettings))
                            }
                          />
                        </EditControl>
                      ) : null}
                    </div>
                  }
                />
              );
            },
          )}
        </SettingsSection>
      ) : null}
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
            <EditControl lockedReason={addLockedReason} disabledReason={editDisabledReason}>
              <Button size="sm" disabled={!canEdit} onClick={servers.add}>
                <PlusIcon aria-hidden />
                <T>Add server</T>
              </Button>
            </EditControl>
          ) : null
        }
      />
      {canManage ? (
        <AgentMcpServerRows
          environmentId={environmentId}
          configs={configs}
          serversOff={settings?.disabledAgentMcpServers ?? []}
          canSwitch={
            canWriteSettings &&
            settings !== null &&
            !projectScoped &&
            !isManagedSettingPath(policy, "disabledAgentMcpServers")
          }
          canAdd={canEdit}
          addLockedReason={addLockedReason}
          editDisabledReason={editDisabledReason}
          onImport={servers.importServer}
        />
      ) : null}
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
}) {
  const projectId = project?.id;
  const query = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({
      environmentId,
      input: projectId === undefined ? {} : { projectId },
    }),
    useMessages(),
  );
  if (projectId !== undefined && query.data !== null) {
    // An older server ignores the project and lists the environment's servers, shown below anyway.
    if (query.data.projectId !== projectId || query.data.servers.length === 0) return null;
  }
  const section = (rows: ReactNode) => (
    <SettingsSection
      id={sectionId}
      title={title}
      description={description}
      headerAction={headerAction}
    >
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
        <SettingsRow
          title={<T>No MCP servers</T>}
          description={
            canManage ? (
              <T>Add one here, or from the servers your agents use below.</T>
            ) : (
              <T>No MCP servers configured on this environment.</T>
            )
          }
        />
      </>,
    );
  }

  const offImpact = gatewayOffImpact(query.data.enabled, query.data.servers);
  const { groups } = groupMcpServers(query.data.servers);
  return section(
    <>
      {offImpact !== null ? (
        <McpGatewayOffRow environmentId={environmentId} impact={offImpact} />
      ) : null}
      {notice}
      <div className="@container/servers divide-y divide-border/50">
        {groups.flatMap(({ servers }) =>
          servers.map((server) => (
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
          )),
        )}
      </div>
    </>,
  );
}

function McpGatewayOffRow({
  environmentId,
  impact,
}: {
  readonly environmentId: EnvironmentId;
  readonly impact: "sign-in-and-use" | "sign-in" | "use";
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 first:rounded-t-xl">
      <p className="min-w-0 text-xs text-muted-foreground">
        {impact === "sign-in" ? (
          <T>The MCP gateway is off, so you can't sign in here.</T>
        ) : impact === "use" ? (
          <T>The MCP gateway is off, so agents don't use these sign-ins.</T>
        ) : (
          <T>The MCP gateway is off. Turn it on in Labs to use sign-ins here.</T>
        )}
      </p>
      <Button
        variant="outline"
        size="sm"
        render={
          <Link to="/settings/labs" search={{ machine: environmentId }} hash="mcp-gateway-beta" />
        }
      >
        <T>Open Labs</T>
      </Button>
    </div>
  );
}

function ServerGroupLabel({ group }: { readonly group: McpServerGroup }) {
  switch (group) {
    case "signed-in":
      return <T context="MCP server group heading">Signed in</T>;
    case "needs-sign-in":
      return <T context="MCP server group heading">Needs sign-in</T>;
    case "other":
      return <T context="MCP server group heading">Other servers</T>;
  }
}

function McpServerActions({
  environmentId,
  name,
  source,
  disabled,
  onEdit,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly source:
    | "agent"
    | {
        readonly transport: McpServerConfig["transport"];
        readonly projectId?: ProjectId;
        readonly projectLabel?: string;
      };
  readonly disabled: boolean;
  readonly onEdit?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const signOut = useAtomCommand(serverEnvironment.mcpGatewaySignOut, { reportFailure: false });
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [removing, setRemoving] = useState<"confirm" | "busy" | null>(null);
  const removeServer = async () => {
    if (source === "agent") {
      return save({
        environmentId,
        input: { patch: { setAgentMcpServerOff: { name, off: true } } },
      });
    }
    if (source.transport.type === "http") {
      const result = await signOut({
        environmentId,
        input: { server: name, removingFrom: source.projectId ?? null },
      });
      if (result._tag === "Failure") return result;
    }
    const patch = source.projectId
      ? { removeProjectMcpServer: { projectId: source.projectId, name } }
      : { mcpServers: { [name]: null } };
    return save({ environmentId, input: { patch } });
  };
  const remove = async () => {
    setRemoving("busy");
    const result = await removeServer();
    setRemoving(null);
    toastManager.add(
      result._tag === "Failure"
        ? {
            type: "error",
            title: gt`Couldn't remove ${{ server: name }}`,
            description: formatEnvironmentQueryError(result.cause, m),
          }
        : { type: "success", title: gt`Removed ${{ server: name }}` },
    );
  };

  return (
    <>
      {onEdit ? (
        <Menu>
          <MenuTrigger
            disabled={disabled}
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Actions for ${{ title: name }}`}
              />
            }
          >
            <EllipsisIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={onEdit}>
              <PencilIcon aria-hidden />
              <T>Edit</T>
            </MenuItem>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={() => setRemoving("confirm")}>
              <Trash2Icon aria-hidden />
              <T>Remove</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : (
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-label={gt`Remove ${{ server: name }} from Supaterm`}
          onClick={() => setRemoving("confirm")}
        >
          <Trash2Icon aria-hidden />
          <T>Remove</T>
        </Button>
      )}
      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && removing !== "busy") setRemoving(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Remove ${{ server: name }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {source !== "agent" && source.projectLabel ? (
                <span className="block break-all">{source.projectLabel}</span>
              ) : null}
              {source === "agent" ? (
                <T>
                  Agents in Supaterm will stop loading this server. The original config stays in
                  place. You can turn it back on under Found in your agents.
                </T>
              ) : source.transport.type === "http" ? (
                <T>Supaterm signs out unless another configuration uses this sign-in.</T>
              ) : (
                <T>Agents stop getting it from Supaterm.</T>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose
              disabled={removing === "busy"}
              render={<Button variant="outline" disabled={removing === "busy"} />}
            >
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={removing === "busy"}
              onClick={() => void remove()}
            >
              {removing === "busy" && <Spinner size="sm" />}
              <T>Remove</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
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
  const offersSignIn = server.signIn === "signed-out" && server.unavailable === undefined;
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
              ...(project === undefined
                ? {}
                : { projectId: project.id, projectLabel: project.workspaceRoot }),
            }}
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
          detail={<ServerAddressText summary={server.summary} />}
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
              <ServerGroupLabel group={group} />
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
  const gt = useGT();
  const { label, detail } = mcpServerNoteCopy(note, project, gt);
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

function mcpServerNoteCopy(
  note: McpServerNote,
  project: boolean,
  gt: ReturnType<typeof useGT>,
): {
  readonly label: string;
  readonly detail: string;
} {
  switch (note.kind) {
    case "signed-in-turned-off":
      return {
        label: gt({ context: "MCP server status" })`Turned off`,
        detail: gt`Turned off in settings. Supaterm still holds its sign-in.`,
      };
    case "signed-in-local":
      return {
        label: gt({ context: "MCP server runs locally as a command" })`Local`,
        detail: gt`Runs on this machine. Supaterm still holds its sign-in.`,
      };
    case "signed-in-insecure":
      return {
        label: gt({ context: "MCP server uses unencrypted HTTP" })`Plain HTTP`,
        detail: gt`Plain HTTP to another machine; Supaterm won't send it a sign-in. Supaterm still holds its sign-in.`,
      };
    case "unreachable":
      return {
        label: gt({ context: "MCP server did not answer" })`Unreachable`,
        detail: gt`Couldn't reach it to check for a sign-in.`,
      };
    case "headers":
      return {
        label: gt({ context: "MCP server authenticates via custom HTTP headers" })`Uses headers`,
        detail: project
          ? gt`Uses the headers set here. Every agent in this project gets it.`
          : gt`Uses the headers set here. Every agent gets it.`,
      };
    case "no-sign-in":
      return {
        label: gt({ context: "MCP server needs no OAuth sign-in" })`No sign-in`,
        detail: project
          ? gt`Needs no sign-in. Every agent in this project gets it.`
          : gt`Needs no sign-in. Every agent gets it.`,
      };
    case "local":
      return {
        label: gt({ context: "MCP server runs locally as a command" })`Local`,
        detail: gt`Runs on this machine; agents start it themselves.`,
      };
    case "insecure":
      return {
        label: gt({ context: "MCP server uses unencrypted HTTP" })`Plain HTTP`,
        detail: gt`Plain HTTP to another machine; Supaterm won't send it a sign-in.`,
      };
    case "turned-off":
      return {
        label: gt({ context: "MCP server status" })`Turned off`,
        detail: gt`Turned off in settings.`,
      };
  }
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

/** Wraps an unavailable edit control so hover and keyboard focus still explain why it is off. */
function EditControl({
  lockedReason,
  disabledReason,
  children,
}: {
  readonly lockedReason: string | undefined;
  readonly disabledReason: string | undefined;
  readonly children: ReactNode;
}) {
  if (lockedReason !== undefined) {
    return <ManagedControl reason={lockedReason}>{children}</ManagedControl>;
  }
  if (disabledReason === undefined) return children;
  return (
    <SharedTooltipTrigger
      render={
        <span
          tabIndex={0}
          role="group"
          aria-disabled="true"
          aria-label={disabledReason}
          className="inline-flex rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
      }
      label={disabledReason}
    >
      <span inert className="inline-flex">
        {children}
      </span>
    </SharedTooltipTrigger>
  );
}

function AgentMcpServerRows({
  environmentId,
  configs,
  serversOff,
  canSwitch,
  canAdd,
  addLockedReason,
  editDisabledReason,
  onImport,
}: {
  readonly environmentId: EnvironmentId;
  readonly configs: Readonly<Record<string, McpServerConfig>>;
  /** The agents' own servers Supaterm's agent sessions skip, by name. */
  readonly serversOff: ReadonlyArray<string>;
  readonly canSwitch: boolean;
  readonly canAdd: boolean;
  readonly addLockedReason: string | undefined;
  readonly editDisabledReason: string | undefined;
  readonly onImport: (server: AgentMcpServer, name: string) => void;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.agentMcpServers({ environmentId, input: {} }),
    useMessages(),
  );
  const [agentFilter, setAgentFilter] = useState<string>("all");
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const isOff = (name: string) => serversOff.includes(name) && !Object.hasOwn(configs, name);
  // The dimmed row and "Turn on" carry the off state; status text would widen the action column.
  const turnedOff = (name: string) => (
    <EditControl lockedReason={undefined} disabledReason={editDisabledReason}>
      <Button
        size="sm"
        variant="outline"
        aria-label={gt`Turn ${{ server: name }} back on for agents in Supaterm`}
        disabled={!canSwitch}
        onClick={() => {
          void updateSettings({
            environmentId,
            input: { patch: { setAgentMcpServerOff: { name, off: false } } },
          });
        }}
      >
        <T context="lets agents load an MCP server again">Turn on</T>
      </Button>
    </EditControl>
  );
  const section = (children: ReactNode, filter?: ReactNode) => (
    <SettingsSection
      id="agent-mcp-servers"
      title={gt`Found in your agents`}
      description={
        <T>
          Servers from your agents' own configs. Adding one copies it to Supaterm without changing
          their files.
        </T>
      }
      headerAction={filter}
    >
      {children}
    </SettingsSection>
  );
  if (query.data === null) {
    return section(
      query.error === null ? (
        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2">
              <Spinner size="sm" tone="muted" />
              <T>Reading your agents' configs…</T>
            </span>
          }
          role="status"
          aria-live="polite"
          aria-busy="true"
        />
      ) : (
        <SettingsRow
          title={<T>Couldn't read your agents' configs</T>}
          description={<span role="alert">{query.error}</span>}
          control={
            <Button variant="outline" size="sm" onClick={() => query.refresh()}>
              <T>Try again</T>
            </Button>
          }
        />
      ),
    );
  }
  const names = new Set(Object.keys(configs));
  // The agents found, once each, in the order they first appear.
  const agents = [
    ...new Map(
      query.data.servers
        .flatMap((server) => server.sources)
        .map((source) => [source.driver, source]),
    ).values(),
  ];
  const shown = agents.some((source) => source.driver === agentFilter) ? agentFilter : "all";
  const servers = sortAgentMcpServers(
    query.data.servers.filter(
      (server) => shown === "all" || server.sources.some((source) => source.driver === shown),
    ),
    configs,
  );
  // A disabled server may come from a file Supaterm doesn't read, such as a plugin's.
  const found = new Set(query.data.servers.map((server) => server.name));
  const unlisted =
    shown === "all" ? serversOff.filter((name) => isOff(name) && !found.has(name)) : [];
  if (servers.length === 0 && unlisted.length === 0) {
    return section(
      <SettingsRow
        title={<T>No MCP servers found</T>}
        description={
          <T>None of Claude, Codex, Cursor, Kiro, Antigravity or fx names one in its config.</T>
        }
      />,
    );
  }
  const filter =
    agents.length < 2 ? undefined : (
      <Select
        value={shown}
        onValueChange={(value) => {
          if (value !== null) setAgentFilter(value);
        }}
      >
        <SelectTrigger aria-label={gt`Show servers from`} className="min-w-40" size="sm">
          <SelectValue>
            {shown === "all" ? (
              <T>All agents</T>
            ) : (
              <AgentOption source={agents.find((source) => source.driver === shown)} />
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup>
          <SelectItem value="all">
            <T>All agents</T>
          </SelectItem>
          {agents.map((source) => (
            <SelectItem key={source.driver} value={source.driver}>
              <AgentOption source={source} />
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    );

  return section(
    <div className="@container/servers divide-y divide-border/50">
      {servers.map((server) => {
        const added = isAgentMcpServerInSupaterm(server, configs);
        const unsupported = server.transport === undefined;
        const off = isOff(server.name);
        const quiet = added || unsupported || off;
        const compactSources = formatAgentSourcesCompact(server.sources);
        const detailSources = formatAgentSourcesDetail(server.sources);
        const summary =
          server.transport === undefined ? undefined : mcpServerTransportSummary(server.transport);
        return (
          <div
            key={`${server.name}\n${server.sources.map((source) => `${source.file}:${source.project ?? ""}`).join("\n")}`}
            className={SERVER_ROW}
          >
            <McpServerTitle
              name={server.name}
              icon={server.icon}
              command={server.transport?.type === "stdio"}
              dimmed={quiet}
              detail={
                summary !== undefined ? (
                  <ServerAddressText summary={summary} />
                ) : server.unsupported === "sse" ? (
                  <span className="block truncate text-xs leading-5 text-muted-foreground">
                    <T>SSE transport</T>
                  </span>
                ) : undefined
              }
            >
              <SharedTooltipTrigger
                render={
                  <span
                    tabIndex={0}
                    className="inline-flex max-w-full cursor-default items-center gap-1.5 rounded-xs text-xs leading-5 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
                label={detailSources}
                className="whitespace-pre-line"
              >
                <AgentIcons sources={server.sources} dimmed={quiet} />
                <span className="truncate">{compactSources}</span>
              </SharedTooltipTrigger>
            </McpServerTitle>
            <div className="flex items-center justify-end">
              {off ? (
                turnedOff(server.name)
              ) : added ? (
                <SharedTooltipTrigger
                  render={
                    <span className="inline-flex cursor-default items-center gap-1 text-xs leading-5 text-muted-foreground" />
                  }
                  label={gt`Already in Supaterm.`}
                >
                  <CheckIcon aria-hidden className="size-3.5 shrink-0" />
                  <T context="agent MCP server already added to Supaterm">Added</T>
                </SharedTooltipTrigger>
              ) : unsupported ? (
                <SharedTooltipTrigger
                  render={
                    <span
                      tabIndex={0}
                      className="inline-flex cursor-default items-center gap-1.5 rounded-xs text-xs leading-5 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    />
                  }
                  label={gt`Uses SSE, which Supaterm doesn't support.`}
                >
                  <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
                  <T context="agent MCP server uses unsupported transport">Unsupported</T>
                </SharedTooltipTrigger>
              ) : (
                <EditControl lockedReason={addLockedReason} disabledReason={editDisabledReason}>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={gt`Add ${{ server: server.name }} to Supaterm`}
                    disabled={!canAdd}
                    onClick={() => onImport(server, suggestMcpServerName(server.name, names))}
                  >
                    <PlusIcon aria-hidden />
                    <T context="verb, adds an agent's MCP server to Supaterm">Add</T>
                  </Button>
                </EditControl>
              )}
            </div>
          </div>
        );
      })}
      {unlisted.map((name) => (
        <div key={`off:${name}`} className={SERVER_ROW}>
          <McpServerTitle name={name} icon={undefined} command={false} dimmed />
          {turnedOff(name)}
        </div>
      ))}
    </div>,
    filter,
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

/** The agents whose configs name a server, once each; their names follow in the text. */
function AgentIcons({
  sources,
  dimmed = false,
}: {
  readonly sources: ReadonlyArray<AgentMcpServerSource>;
  readonly dimmed?: boolean;
}) {
  const agents = [...new Map(sources.map((source) => [source.driver, source])).values()];
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center gap-1", dimmed && "opacity-60")}
    >
      {agents.map((source) => (
        <ProviderInstanceIcon
          key={source.driver}
          driverKind={source.driver}
          displayName={source.agent}
          badgeContent="none"
          iconClassName="size-3.5"
        />
      ))}
    </span>
  );
}

/** An agent with its logo, as the filter lists it. */
function AgentOption({ source }: { readonly source: AgentMcpServerSource | undefined }) {
  if (source === undefined) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <ProviderInstanceIcon
        driverKind={source.driver}
        displayName={source.agent}
        badgeContent="none"
        iconClassName="size-3.5"
      />
      {source.agent}
    </span>
  );
}
