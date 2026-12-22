import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { configOf } from "@supaterm/client-runtime/tools-settings";
import {
  AuthSettingsWriteScope,
  isManagedSettingPath,
  type EnvironmentId,
  type McpServerConfig,
  type ProjectId,
} from "@supaterm/contracts";
import { EllipsisIcon, PencilIcon, Trash2Icon } from "@supaterm/icons";
import { isSupatermMcpServer, isAgentMcpServerOff } from "@supaterm/shared/agentTools";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useManagedPolicy } from "../../state/managedPolicy";
import { mcpFailuresByEnvironmentAtom } from "../../state/presentation";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { McpSessionSignIn } from "../chat/McpSignInAction";
import { ManagedControl } from "../ManagedPolicy";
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
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";

export function useMcpServerSettings(environmentId: EnvironmentId) {
  const gt = useGT();
  const { scope, groups } = useSettingsScope();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const canManage = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(environmentId),
  );
  const projectScoped = scope.kind === "project" || scope.kind === "checkout";
  // The selected project on this environment: one entry, or one per checkout it has here.
  const projects = projectScoped
    ? scope.members.filter((member) => member.environmentId === environmentId)
    : [];
  const inScope = (projectId: ProjectId | null) =>
    !projectScoped || projectId === null || projects.some((project) => project.id === projectId);
  const failures =
    useAtomValue(mcpFailuresByEnvironmentAtom)
      .find((entry) => entry.environmentId === environmentId)
      ?.failures.filter(({ projectId }) => inScope(projectId)) ?? [];
  const rememberedApprovals = settings?.mcpGatewayEnabled
    ? settings.codexMcpToolApprovals.filter(({ projectId }) => inScope(projectId))
    : [];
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
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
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
  const managed = policy && gt`Managed by ${{ organization: policy.organization }}.`;
  const navigate = useNavigate();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const disabledServers =
    canManage && settings
      ? settings.disabledAgentMcpServers.filter((name) =>
          projects.length === 0
            ? isAgentMcpServerOff(settings, name, null)
            : projects.every(({ id }) => isAgentMcpServerOff(settings, name, id)),
        )
      : [];
  const disabledServersLocked = isManagedSettingPath(policy, "disabledAgentMcpServers")
    ? managed
    : undefined;
  const notices = (
    <>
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
                  : definedBy === "agent" &&
                      canDisable &&
                      !isSupatermMcpServer(settings, name, projectId)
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
                            definedBy === "project"
                              ? writeDisabledReason
                              : (editDisabledReason ?? writeDisabledReason)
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
      {disabledServers.length > 0 ? (
        <SettingsSection id="disabled-agent-mcp-servers" title={gt`Disabled agent servers`}>
          {disabledServers.map((name) => (
            <SettingsRow
              key={name}
              title={name}
              control={
                <EditControl
                  lockedReason={disabledServersLocked}
                  disabledReason={editDisabledReason ?? writeDisabledReason}
                >
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={gt`Turn ${{ server: name }} back on for agents in Supaterm`}
                    disabled={!canEdit || !canWriteSettings || disabledServersLocked !== undefined}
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
              }
            />
          ))}
        </SettingsSection>
      ) : null}
    </>
  );
  return {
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
  };
}

export function ProviderMcpNotices({ environmentId }: { environmentId: EnvironmentId }) {
  return useMcpServerSettings(environmentId).notices;
}

export function McpServerActions({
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
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [removing, setRemoving] = useState<"confirm" | "busy" | null>(null);
  const removeServer = async () => {
    if (source === "agent") {
      return save({
        environmentId,
        input: { patch: { setAgentMcpServerOff: { name, off: true } } },
      });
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
                  place. You can turn it back on under Disabled agent servers.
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

/** Wraps an unavailable edit control so hover and keyboard focus still explain why it is off. */
export function EditControl({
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
