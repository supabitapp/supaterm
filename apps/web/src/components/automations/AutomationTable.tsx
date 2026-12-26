import { WebhookDeliveriesDialog } from "./WebhookDetails";
import { textDirection } from "~/textDirection";
import {
  CircleAlertIcon,
  EllipsisIcon,
  FolderIcon,
  MessageSquareIcon,
  PencilIcon,
  PlayIcon,
  SendIcon,
  TrashIcon,
} from "@supaterm/icons";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2ThreadReference } from "@supaterm/contracts/orchestrationV2";
import { type ScheduledTask, reportedScheduledRunStatus } from "@supaterm/contracts/scheduledTask";
import type { LiveScheduledTask } from "@supaterm/client-runtime/state/server";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { threadReferenceRef } from "@supaterm/client-runtime/thread-origin";

import { useInlineConfirm } from "../../hooks/useInlineConfirm";
import { useClientSettings } from "../../hooks/useSettings";
import { useNowMinuteMs } from "../../hooks/useNowMinute";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { linkedThreadRouteParams } from "../../linkedThreadSurface";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useLinkedThreadOpen } from "../../state/linkedThreadView";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useThreadTitle } from "../../state/threadTitles";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ProjectFavicon } from "../ProjectFavicon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Switch } from "../ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { lastRunLabel, nextRunLabel, relativeLabel, scheduleSummary } from "./automations.logic";

const RUN_STATUS_BADGE = {
  failed: { Icon: CircleAlertIcon, variant: "error" },
  running: { Icon: SendIcon, variant: "secondary" },
} as const;

const WIDE_COLUMN = "hidden @4xl/automations:table-cell";

export interface AutomationTableEntry {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly task: LiveScheduledTask;
  /** The server's IANA zone for fixed-time schedules; absent from older servers. */
  readonly timeZone: string | undefined;
  readonly project: SidebarProjectSnapshot | null;
}

export function AutomationTable({
  entries,
  showProject,
  showEnvironment,
  onEdit,
}: {
  readonly entries: readonly AutomationTableEntry[];
  readonly showProject: boolean;
  readonly showEnvironment: boolean;
  readonly onEdit: (environmentId: EnvironmentId, task: ScheduledTask) => void;
}) {
  const gt = useGT();
  const now = useNowMinuteMs();
  return (
    <div className="@container/automations overflow-hidden rounded-[inherit]">
      <Table aria-label={gt`Automations`}>
        <TableHeader>
          <TableRow>
            <TableHead className="w-full">
              <span className="ms-2">
                <T>Automation</T>
              </span>
            </TableHead>
            {showProject ? (
              <TableHead className={WIDE_COLUMN}>
                <T>Project</T>
              </TableHead>
            ) : null}
            {showEnvironment ? (
              <TableHead className={WIDE_COLUMN}>
                <T>Environment</T>
              </TableHead>
            ) : null}
            <TableHead className={WIDE_COLUMN}>
              <Popover>
                <PopoverTrigger
                  openOnHover
                  delay={250}
                  closeDelay={100}
                  render={
                    <button
                      type="button"
                      className="cursor-help rounded-sm underline decoration-muted-foreground/50 decoration-dotted underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    />
                  }
                >
                  <T>Schedule</T>
                </PopoverTrigger>
                <PopoverPopup side="top" tooltipStyle>
                  <T>Fixed times use the environment's time zone.</T>
                </PopoverPopup>
              </Popover>
            </TableHead>
            <TableHead className={WIDE_COLUMN}>
              <T>Last run</T>
            </TableHead>
            <TableHead>
              <T>Next run</T>
            </TableHead>
            <TableHead>
              <span className="sr-only">
                <T>Enabled</T>
              </span>
            </TableHead>
            <TableHead>
              <span className="sr-only">
                <T>Actions</T>
              </span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => (
            <AutomationRow
              key={`${entry.environmentId}:${entry.task.id}`}
              entry={entry}
              showProject={showProject}
              showEnvironment={showEnvironment}
              now={now}
              onEdit={() => onEdit(entry.environmentId, entry.task)}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function automationActionsId(environmentId: EnvironmentId, taskId: ScheduledTask["id"]) {
  return `automation-actions-${environmentId}:${taskId}`;
}

function AutomationRow({
  entry: { environmentId, environmentLabel, task, timeZone, project },
  showProject,
  showEnvironment,
  now,
  onEdit,
}: {
  readonly entry: AutomationTableEntry;
  readonly showProject: boolean;
  readonly showEnvironment: boolean;
  readonly now: number;
  readonly onEdit: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const threadRef = task.threadId ? scopeThreadRef(environmentId, task.threadId) : null;
  const [deliveries, setDeliveries] = useState(false);
  const [acting, setActing] = useState(false);
  const busy = acting || task.togglePending === true;
  const canEdit = canOperate && !task.togglePending;
  const confirm = useInlineConfirm<"delete">();
  const toggle = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "scheduled task enabled",
  });
  const run = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run now",
  });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled task delete",
  });
  const edit = () => {
    if (canEdit && readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) onEdit();
  };
  const act = async (action: "run" | "delete" | { enabled: boolean }) => {
    if (busy || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    const isToggle = typeof action === "object";
    if (!isToggle) setActing(true);
    const result = isToggle
      ? await toggle({ environmentId, input: { id: task.id, enabled: action.enabled } })
      : action === "run"
        ? await run({ environmentId, input: { id: task.id } })
        : await remove({ environmentId, input: { id: task.id } });
    if (!isToggle) setActing(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not update automation`,
          description: String(squashAtomCommandFailure(result)),
        }),
      );
    }
  };
  const titleDirection = textDirection(task.title);
  const [cutOffTitle, setCutOffTitle] = useState<string | null>(null);
  const titleClipped = cutOffTitle === task.title;
  const titleProps = {
    dir: titleDirection,
    ref: (label: HTMLElement | null) => {
      if (!label) return;
      return observeResize(label, () =>
        setCutOffTitle(label.scrollWidth > label.clientWidth ? task.title : null),
      );
    },
    className: cn(
      "block max-w-full truncate rounded-sm text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      canEdit && "cursor-pointer",
      task.enabled ? "text-foreground" : "text-muted-foreground",
    ),
  };
  const projectLabel = project?.displayName ?? gt`Project removed`;
  const schedule = scheduleSummary(task.schedule, timestampFormat, timeZone, task.nextRunAt, m);

  return (
    <TableRow
      className={cn(canEdit && "cursor-pointer")}
      onClick={(event) => {
        // Controls in the row and its portaled menu handle their own clicks.
        if (
          !(event.target instanceof Element) ||
          !event.currentTarget.contains(event.target) ||
          event.target.closest("a, button, input, [role=switch]")
        ) {
          return;
        }
        edit();
      }}
    >
      <TableCell className="max-w-0">
        <div className="ms-2">
          <SharedTooltipTrigger
            render={
              canEdit ? (
                <button {...titleProps} type="button" onClick={edit} />
              ) : (
                <span {...titleProps} tabIndex={titleClipped ? 0 : undefined} />
              )
            }
            label={<span dir={titleDirection}>{task.title}</span>}
            align="start"
            disabled={!titleClipped}
          >
            {task.title}
          </SharedTooltipTrigger>
          <span className="block truncate text-muted-foreground @4xl/automations:hidden">
            {showProject ? (
              <>
                <bdi dir={textDirection(projectLabel)}>{projectLabel}</bdi>
                {" · "}
              </>
            ) : null}
            {showEnvironment ? (
              <>
                <bdi dir={textDirection(environmentLabel)}>{environmentLabel}</bdi>
                {" · "}
              </>
            ) : null}
            {schedule}
          </span>
          {task.createdFrom && task.createdFrom.threadId !== task.threadId ? (
            <span className="block truncate text-muted-foreground">
              <T>
                Scheduled by{" "}
                <Var>
                  <ThreadReferenceLink environmentId={environmentId} reference={task.createdFrom} />
                </Var>
              </T>
            </span>
          ) : null}
          {task.lastRunError ? (
            <Popover>
              <PopoverTrigger
                openOnHover
                delay={250}
                closeDelay={100}
                render={
                  <button
                    type="button"
                    dir="auto"
                    className="block max-w-full cursor-help truncate rounded-sm text-left text-destructive outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
              >
                {task.lastRunError}
              </PopoverTrigger>
              <PopoverPopup side="bottom" align="start" tooltipStyle className="w-max max-w-sm">
                <p className="max-h-60 overflow-y-auto whitespace-normal wrap-anywhere">
                  {task.lastRunError}
                </p>
              </PopoverPopup>
            </Popover>
          ) : null}
        </div>
      </TableCell>
      {showProject ? (
        <TableCell className={WIDE_COLUMN}>
          <span className="flex max-w-40 items-center gap-1.5 text-muted-foreground">
            {project ? (
              <ProjectFavicon project={project} className="pointer-events-none" />
            ) : (
              <FolderIcon aria-hidden className="size-3.5 shrink-0" />
            )}
            <span className="truncate" dir={textDirection(projectLabel)}>
              {projectLabel}
            </span>
          </span>
        </TableCell>
      ) : null}
      {showEnvironment ? (
        <TableCell className={WIDE_COLUMN}>
          <span
            className="block max-w-36 truncate text-muted-foreground"
            dir={textDirection(environmentLabel)}
          >
            {environmentLabel}
          </span>
        </TableCell>
      ) : null}
      <TableCell className={WIDE_COLUMN}>
        <span className="tabular-nums text-muted-foreground">{schedule}</span>
      </TableCell>
      <TableCell className={WIDE_COLUMN}>
        <LastRunStatus task={task} now={now} />
      </TableCell>
      <TableCell>
        <span className="tabular-nums text-muted-foreground">
          {task.togglePending
            ? gt`Updating…`
            : task.enabled && task.nextRunAt
              ? relativeLabel(task.nextRunAt, now, m)
              : nextRunLabel(task, now, m)}
        </span>
      </TableCell>
      <TableCell>
        <span className="flex items-center">
          <Switch
            checked={task.enabled}
            aria-busy={task.togglePending}
            disabled={busy || !canOperate || (!task.enabled && !!task.blockedByPolicy)}
            hitArea="comfortable"
            aria-label={
              task.enabled
                ? gt`Pause ${{ title: task.title }}`
                : gt`Resume ${{ title: task.title }}`
            }
            onCheckedChange={(enabled) => void act({ enabled })}
          />
        </span>
      </TableCell>
      <TableCell>
        <Menu>
          <MenuTrigger
            id={automationActionsId(environmentId, task.id)}
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                className="me-1"
                disabled={busy}
                aria-label={gt`Actions for ${{ title: task.title }}`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem disabled={!canOperate} onClick={edit}>
              <PencilIcon />
              <T context="verb">Edit</T>
            </MenuItem>
            {task.schedule.type === "webhook" ? (
              <MenuItem disabled={!canOperate} onClick={() => setDeliveries(true)}>
                <T>Deliveries</T>
              </MenuItem>
            ) : (
              <MenuItem
                disabled={!canOperate || task.lastRunStatus === "running"}
                onClick={() => void act("run")}
              >
                <PlayIcon />
                <T>Run now</T>
              </MenuItem>
            )}
            {threadRef ? (
              <MenuItem
                onClick={() =>
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(threadRef),
                  })
                }
              >
                <MessageSquareIcon />
                <T>Open thread</T>
              </MenuItem>
            ) : null}
            <MenuSeparator />
            <MenuItem
              disabled={!canOperate}
              {...confirm.bind("delete", () => void act("delete"))}
              variant="destructive"
            >
              <TrashIcon />
              {confirm.armed === "delete" ? (
                <T>Confirm delete</T>
              ) : (
                <T context="verb, deletes an automation">Delete</T>
              )}
            </MenuItem>
          </MenuPopup>
        </Menu>
        {deliveries && canOperate && task.schedule.type === "webhook" ? (
          <WebhookDeliveriesDialog
            task={task}
            environmentId={environmentId}
            onClose={() => setDeliveries(false)}
          />
        ) : null}
      </TableCell>
    </TableRow>
  );
}

function ThreadReferenceLink({
  environmentId,
  reference,
}: {
  readonly environmentId: EnvironmentId;
  readonly reference: OrchestrationV2ThreadReference;
}) {
  const gt = useGT();
  const ref = threadReferenceRef(reference, environmentId);
  const title = useThreadTitle(ref, environmentId) || reference.title?.trim() || gt`Open thread`;
  const open = useLinkedThreadOpen(environmentId, ref.environmentId);
  const linkProps = {
    className:
      "rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    dir: textDirection(title),
  };
  return open === "direct" ? (
    <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(ref)} {...linkProps}>
      {title}
    </Link>
  ) : (
    <Link
      to="/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId"
      params={linkedThreadRouteParams({ viaEnvironmentId: environmentId, ...ref })}
      {...linkProps}
    >
      {title}
    </Link>
  );
}

export function AutomationTableSkeleton() {
  return (
    <div aria-hidden className="divide-y divide-border/50">
      <div className="flex h-10 items-center px-4">
        <div className="h-3 w-20 rounded bg-muted/60" />
      </div>
      {[0, 1].map((index) => (
        <div key={index} className="flex h-12 items-center gap-4 px-4 sm:h-11">
          <div className="h-4 w-1/3 rounded bg-muted" />
          <div className="ms-auto h-3 w-12 rounded bg-muted/60" />
          <div className="h-4.5 w-7.5 rounded-full bg-muted/60" />
          <div className="size-4 rounded bg-muted/60" />
        </div>
      ))}
    </div>
  );
}

function LastRunStatus({ task, now }: { readonly task: ScheduledTask; readonly now: number }) {
  const gt = useGT();
  const m = useMessages();
  const status = task.lastRunStatus;
  const label = lastRunLabel(task, now, m);
  if (reportedScheduledRunStatus(task) === "queued") {
    return <Badge variant="outline">{label}</Badge>;
  }
  if (status === "never" || status === "succeeded") {
    return (
      <span className="tabular-nums text-muted-foreground">
        {label ?? gt({ context: "automation has not run yet" })`Never`}
      </span>
    );
  }
  const { Icon, variant } = RUN_STATUS_BADGE[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden />
      {label}
    </Badge>
  );
}
