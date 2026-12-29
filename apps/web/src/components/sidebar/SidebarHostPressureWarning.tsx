import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  hostReportsMoveBlockers,
  threadCanMoveNow,
} from "@supaterm/client-runtime/state/peerLinks";
import {
  canHideHostPressureUntilClear,
  type HostPressureHide,
  HostPressureDismissals,
  hideHostPressure,
  hostPressureExplanation,
  hostPressureSummary,
  hostPressureTitle,
  shownHostPressureKinds,
} from "@supaterm/client-runtime/host-pressure-dismissals";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { EnvironmentMachineKind, ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  hostPressureRanking,
  type HostPressure,
  type HostPressureAgent,
  type HostPressureKind,
} from "@supaterm/contracts/resourceTelemetry";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, plural, part } from "gt-react";
import {
  ArrowRightLeftIcon,
  BotIcon,
  CalendarClockIcon,
  CircleCheckIcon,
  CircleStopIcon,
  ClockIcon,
  EllipsisIcon,
  MessageSquareIcon,
  TriangleAlertIcon,
  XIcon,
} from "@supaterm/icons";
import { memo, useRef, useState, type ReactNode } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinuteMs } from "../../hooks/useNowMinute";
import { observeResize } from "../../lib/observeResize";
import { formatBytes } from "../../lib/formatBytes";
import { useQuietThreadShell, useServerConfigs } from "../../state/entities";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { canMoveThreadsAtom, openThreadHandoffDialog } from "../../state/threadHandoff";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useForceStopThread } from "../chat/useForceStopThread";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button, InlineButton } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Popover, PopoverClose, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";

type GT = ReturnType<typeof useGT>;
type Strained = {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly machine: EnvironmentMachineKind;
  readonly pressure: HostPressure;
  readonly kinds: ReadonlyArray<HostPressureKind>;
};

const DISMISSALS_KEY = "supaterm:host-pressure-dismissals";

export const SidebarHostPressureWarning = memo(function SidebarHostPressureWarning() {
  const m = useMessages();
  const popupRef = useRef<HTMLDivElement>(null);
  const configs = useServerConfigs();
  const pressures = useAtomValue(environmentHostPressureAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const [dismissals, setDismissals] = useLocalStorage(DISMISSALS_KEY, [], HostPressureDismissals);
  const now = useNowMinuteMs();
  const strained = [...configs].flatMap(([environmentId, config]): ReadonlyArray<Strained> => {
    const pressure = pressures.get(environmentId);
    const connected = presentations.get(environmentId)?.connection.phase === "connected";
    if (!connected || pressure === undefined) return [];
    const kinds = shownHostPressureKinds(dismissals, { environmentId, pressure }, now);
    return kinds.length > 0
      ? [
          {
            environmentId,
            label: config.environment.label,
            machine: resolveEnvironmentMachineKind(config),
            pressure,
            kinds,
          },
        ]
      : [];
  });
  const only = strained.length === 1 ? strained[0]! : null;
  if (strained.length === 0) return null;
  // One icon in the footer utility row, so warnings never shift the thread list above.
  const { title, kinds } = hostPressureSummary(strained);
  const fullTitle = m(title);
  // The click time, not the minute tick, so an hour is a full hour.
  const hide = (choice: HostPressureHide) =>
    setDismissals((current) => hideHostPressure(current, strained, choice, Date.now()));
  const canHideUntilClear = canHideHostPressureUntilClear(strained);
  const dismissLabel = <T>Dismiss notice</T>;
  const dismissMenu = (
    <Menu>
      <SharedTooltipTrigger
        label={dismissLabel}
        render={<MenuTrigger render={<Button variant="ghost-muted" size="icon-sm" />} />}
      >
        <XIcon />
        <span className="sr-only">{dismissLabel}</span>
      </SharedTooltipTrigger>
      <MenuPopup align="end">
        {canHideUntilClear ? (
          <MenuItem onClick={() => hide("untilClear")}>
            <CircleCheckIcon />
            <T>Until it clears</T>
          </MenuItem>
        ) : null}
        <MenuItem onClick={() => hide("hour")}>
          <ClockIcon />
          <T>For 1 hour</T>
        </MenuItem>
        <MenuItem onClick={() => hide("tomorrow")}>
          <CalendarClockIcon />
          <T>Until tomorrow</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
  return (
    <SidebarMenuItem className="shrink-0 @max-[14.5rem]:[&:has(+[data-sidebar-update])]:-me-0.5">
      <Popover>
        <SharedTooltipTrigger
          render={
            <PopoverTrigger
              render={
                <SidebarMenuButton
                  size="icon"
                  type="button"
                  aria-label={fullTitle}
                  data-host-pressure={strained.map((entry) => entry.environmentId).join(" ")}
                />
              }
            />
          }
          label={fullTitle}
        >
          <span className="inline-flex text-warning-foreground">
            <TriangleAlertIcon className="size-4" />
          </span>
        </SharedTooltipTrigger>
        <PopoverPopup
          ref={popupRef}
          initialFocus={popupRef}
          side="top"
          align="end"
          padding="compact"
          width="md"
        >
          <div className="flex flex-col gap-2 [&>ul]:border-t [&>ul]:border-border/60">
            {kinds.map((kind, index) => (
              <PressureNotice
                key={kind}
                kind={kind}
                title={
                  kinds.length === 1 ? fullTitle : m(hostPressureTitle(kind, only?.label ?? null))
                }
                pressure={only?.pressure ?? null}
                action={index === 0 ? dismissMenu : null}
              />
            ))}
            {only ? (
              <AgentList environmentId={only.environmentId} pressure={only.pressure} />
            ) : (
              <MachinesDetails strained={strained} showKinds={kinds.length > 1} />
            )}
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
});

function PressureNotice({
  kind,
  title,
  pressure,
  action,
}: {
  readonly kind: HostPressureKind;
  readonly title: string;
  readonly pressure: HostPressure | null;
  readonly action: ReactNode;
}) {
  const m = useMessages();
  const explanation = hostPressureExplanation(kind, pressure, formatBytes);
  return (
    <div>
      <div className="flex items-center gap-2">
        <TriangleAlertIcon className="size-4 shrink-0 text-warning-foreground" />
        <div className="min-w-0 flex-1">
          <PopoverTitle>
            <span className="block text-balance wrap-anywhere leading-4">{title}</span>
          </PopoverTitle>
        </div>
        {action && <div className="-me-1 flex">{action}</div>}
      </div>
      {explanation === null ? null : (
        <p className="mt-1 ps-6 text-xs text-pretty text-muted-foreground">{m(explanation)}</p>
      )}
    </div>
  );
}

function MachinesDetails({
  strained,
  showKinds,
}: {
  readonly strained: ReadonlyArray<Strained>;
  readonly showKinds: boolean;
}) {
  const m = useMessages();
  return (
    <div className="flex flex-col gap-2">
      {strained.map((entry) => (
        <section key={entry.environmentId} className="border-t border-border/60 pt-2">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <EnvironmentMachineIcon
              kind={entry.machine}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="wrap-anywhere">{entry.label}</span>
          </div>
          {showKinds ? (
            <p className="ps-6 text-xs text-muted-foreground">
              {entry.kinds.map((kind) => m(hostPressureTitle(kind, null))).join(" · ")}
            </p>
          ) : null}
          <AgentList environmentId={entry.environmentId} pressure={entry.pressure} />
        </section>
      ))}
    </div>
  );
}

function AgentList(props: {
  readonly environmentId: EnvironmentId;
  readonly pressure: HostPressure;
}) {
  const gt = useGT();
  const rankedBy = hostPressureRanking(props.pressure);
  if (props.pressure.heaviestAgents.length === 0) return null;
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)_auto_1.75rem] gap-y-0.5 pt-1.5 sm:grid-cols-[minmax(0,1fr)_auto_1.5rem]">
      {props.pressure.heaviestAgents.map((agent, index) => {
        const usage = (
          <span className="ms-2 text-end font-medium whitespace-nowrap tabular-nums">
            {hostPressureAgentUsage(gt, agent, rankedBy)}
          </span>
        );
        return (
          <li
            key={agent.threadId ?? `${agent.agent}:${index}`}
            className="col-span-full grid min-h-7 grid-cols-subgrid items-center text-xs"
          >
            {agent.threadId === null ? (
              <>
                <span className="flex items-center gap-2 text-muted-foreground">
                  <BotIcon className="size-4 shrink-0" />
                  <span className="wrap-anywhere">{gt`${{ agent: agent.agent }} (shared)`}</span>
                </span>
                {usage}
              </>
            ) : (
              <ThreadAgent
                threadRef={scopeThreadRef(props.environmentId, agent.threadId)}
                agent={agent.agent}
                usage={usage}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function hostPressureAgentUsage(
  gt: GT,
  agent: HostPressureAgent,
  rankedBy: "memory" | "cpu",
): string {
  return rankedBy === "memory" || agent.cpuCores === null
    ? formatBytes(agent.memoryBytes)
    : gt`${plural(
        { count: agent.cpuCores },
        {
          one: part`${{ count: agent.cpuCores }} core`,
          other: part`${{ count: agent.cpuCores }} cores`,
        },
      )}`;
}

function ThreadAgent({
  threadRef,
  agent,
  usage,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly agent: string;
  readonly usage: ReactNode;
}) {
  const navigate = useNavigate();
  const thread = useQuietThreadShell(threadRef);
  const name = thread?.title ?? agent;
  const [cutOffName, setCutOffName] = useState<string | null>(null);
  return (
    <>
      <span className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center justify-items-start gap-2 [--inline-button-text-align:start] [--inline-button-white-space:normal] *:max-w-full">
        <MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" />
        <SharedTooltipTrigger
          label={name}
          disabled={cutOffName !== name}
          render={
            <InlineButton
              touchTarget="padded"
              onClick={() =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(threadRef),
                })
              }
            />
          }
        >
          <span
            dir={textDirection(name)}
            className="line-clamp-2 wrap-anywhere"
            ref={(label) => {
              if (!label) return;
              return observeResize(label, () =>
                setCutOffName(label.scrollHeight > label.clientHeight ? name : null),
              );
            }}
          >
            {name}
          </span>
        </SharedTooltipTrigger>
      </span>
      {usage}
      <ThreadPressureActions threadRef={threadRef} thread={thread} name={name} />
    </>
  );
}

function ThreadPressureActions({
  threadRef,
  thread,
  name,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly thread: ReturnType<typeof useQuietThreadShell>;
  readonly name: string;
}) {
  const gt = useGT();
  const { environmentId, threadId } = threadRef;
  const { canForceStop, stoppingThreadId, forceStopThread } = useForceStopThread(environmentId);
  const reportsBlockers = hostReportsMoveBlockers(useServerConfigs().get(environmentId));
  const canMove =
    useAtomValue(canMoveThreadsAtom(environmentId)) &&
    reportsBlockers &&
    thread !== null &&
    threadCanMoveNow(thread);
  if (!canMove && !canForceStop) return null;
  const stopping = stoppingThreadId === threadId;
  return (
    <div className="-me-1 ms-1 flex">
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Thread actions for ${{ title: name }}`}
            />
          }
        >
          {stopping ? <Spinner /> : <EllipsisIcon />}
        </MenuTrigger>
        <MenuPopup align="end">
          <div className="grid">
            {canMove ? (
              <MenuItem
                nativeButton
                render={<PopoverClose />}
                onClick={() => openThreadHandoffDialog(threadRef)}
              >
                <ArrowRightLeftIcon />
                <T>Move</T>
              </MenuItem>
            ) : null}
            {canForceStop ? (
              <MenuItem
                variant="destructive"
                disabled={stopping}
                onClick={() =>
                  void forceStopThread(
                    threadId,
                    thread?.latestRun?.status === "queued" ? undefined : thread?.latestRun?.runId,
                  )
                }
              >
                <CircleStopIcon />
                {stopping ? <T>Force stopping...</T> : <T>Force stop</T>}
              </MenuItem>
            ) : null}
          </div>
        </MenuPopup>
      </Menu>
    </div>
  );
}
