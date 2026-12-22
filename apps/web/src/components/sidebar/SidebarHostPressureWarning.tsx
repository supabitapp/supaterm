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
  macOSMemoryMessage,
  shownHostPressureKinds,
} from "@supaterm/client-runtime/host-pressure-dismissals";
import {
  type EnvironmentId,
  type EnvironmentMachineKind,
  type ScopedThreadRef,
  resolveEnvironmentMachineKind,
  HOST_PRESSURE_KINDS,
  type HostPressure,
  type HostPressureAgent,
  type HostPressureKind,
  hostPressureRanking,
} from "@supaterm/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, plural, part } from "gt-react";
import {
  ArrowRightLeftIcon,
  CalendarClockIcon,
  ChevronUpIcon,
  CircleCheckIcon,
  CircleStopIcon,
  ClockIcon,
  ClockSnoozeIcon,
  EllipsisIcon,
  TriangleAlertIcon,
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
  const fullTitle = m(
    only === null ? hostPressureSummary(strained) : hostPressureTitle(only.kinds[0]!, only.label),
  );
  // The click time, not the minute tick, so an hour is a full hour.
  const hide = (choice: HostPressureHide) =>
    setDismissals((current) => hideHostPressure(current, strained, choice, Date.now()));
  const canHideUntilClear = canHideHostPressureUntilClear(strained);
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
          <div className="flex flex-col gap-3 pt-1">
            {only ? (
              <>
                {only.kinds.map((kind) => (
                  <PressureNotice
                    key={kind}
                    kind={kind}
                    title={m(hostPressureTitle(kind, only.label))}
                    pressure={only.pressure}
                  />
                ))}
                <AgentList environmentId={only.environmentId} pressure={only.pressure} />
              </>
            ) : (
              <MachinesDetails strained={strained} summary={fullTitle} />
            )}
          </div>
          <div className="-mx-1.5 mt-2 grid border-t border-border/60 pt-1.5">
            <Menu>
              <MenuTrigger render={<Button variant="ghost-muted" size="xs" />}>
                <ClockSnoozeIcon className="size-4" />
                <span className="me-auto ms-1">
                  <T>Dismiss notice</T>
                </span>
                <ChevronUpIcon />
              </MenuTrigger>
              <MenuPopup side="top" align="start">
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
}: {
  readonly kind: HostPressureKind;
  readonly title: string;
  readonly pressure: HostPressure | null;
}) {
  const m = useMessages();
  const explanation = hostPressureExplanation(kind, pressure, formatBytes);
  return (
    <div className="flex items-start gap-2">
      <TriangleAlertIcon className="size-4 shrink-0 text-warning-foreground" />
      <div className="min-w-0">
        <PopoverTitle>
          <span className="wrap-anywhere leading-4">{title}</span>
        </PopoverTitle>
        {explanation === null ? null : (
          <p className="mt-1 text-xs text-pretty text-muted-foreground">{m(explanation)}</p>
        )}
      </div>
    </div>
  );
}

function MachinesDetails({
  strained,
  summary,
}: {
  readonly strained: ReadonlyArray<Strained>;
  readonly summary: string;
}) {
  const m = useMessages();
  const kinds = HOST_PRESSURE_KINDS.filter((kind) =>
    strained.some((entry) => entry.kinds.includes(kind)),
  );
  return (
    <>
      {kinds.map((kind) => (
        <PressureNotice
          key={kind}
          kind={kind}
          title={kinds.length === 1 ? summary : m(hostPressureTitle(kind, null))}
          pressure={null}
        />
      ))}
      <div className="flex flex-col gap-2">
        {strained.map((entry) => (
          <section key={entry.environmentId}>
            <div className="flex items-center gap-2 text-xs font-semibold">
              <EnvironmentMachineIcon
                kind={entry.machine}
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="wrap-anywhere">{entry.label}</span>
            </div>
            <div className="ps-6">
              {kinds.length > 1 ? (
                <p className="text-xs text-muted-foreground">
                  {entry.kinds.map((kind) => m(hostPressureTitle(kind, null))).join(" · ")}
                </p>
              ) : null}
              {entry.kinds.includes("memory") && entry.pressure.macOSMemory ? (
                <p className="text-xs text-muted-foreground">
                  {m(macOSMemoryMessage(entry.pressure.macOSMemory, formatBytes))}
                </p>
              ) : null}
              <AgentList environmentId={entry.environmentId} pressure={entry.pressure} />
            </div>
          </section>
        ))}
      </div>
    </>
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
    <ul className="grid grid-cols-[minmax(0,1fr)_auto_1.75rem] gap-y-0.5 sm:grid-cols-[minmax(0,1fr)_auto_1.5rem]">
      {props.pressure.heaviestAgents.map((agent, index) => {
        const usage = (
          <span className="ms-2 text-end whitespace-nowrap text-muted-foreground tabular-nums">
            {hostPressureAgentUsage(gt, agent, rankedBy)}
          </span>
        );
        return (
          <li
            key={agent.threadId ?? `${agent.agent}:${index}`}
            className="col-span-full grid min-h-6 grid-cols-subgrid items-center text-xs"
          >
            {agent.threadId === null ? (
              <>
                <span className="wrap-anywhere text-muted-foreground">{gt`${{ agent: agent.agent }} (shared)`}</span>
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
      <span className="flex min-w-0 [--inline-button-text-align:start] [--inline-button-white-space:normal] *:max-w-full">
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
