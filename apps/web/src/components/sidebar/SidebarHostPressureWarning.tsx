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
  ChevronDownIcon,
  CircleCheckIcon,
  CircleStopIcon,
  ClockIcon,
  ClockSnoozeIcon,
  EllipsisIcon,
  MonitorIcon,
  TriangleAlertIcon,
} from "@supaterm/icons";
import { memo } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinuteMs } from "../../hooks/useNowMinute";
import { formatBytes } from "../../lib/formatBytes";
import { useQuietThreadShell, useServerConfigs } from "../../state/entities";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { canMoveThreadsAtom, openThreadHandoffDialog } from "../../state/threadHandoff";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useForceStopThread } from "../chat/useForceStopThread";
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
  readonly pressure: HostPressure;
  readonly kinds: ReadonlyArray<HostPressureKind>;
};

const DISMISSALS_KEY = "supaterm:host-pressure-dismissals";

export const SidebarHostPressureWarning = memo(function SidebarHostPressureWarning() {
  const m = useMessages();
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
      ? [{ environmentId, label: config.environment.label, pressure, kinds }]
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
        <PopoverPopup side="top" align="end" padding="compact" width="md">
          <PressureDetails strained={strained} only={only} fullTitle={fullTitle} />
          <div className="-mx-1.5 mt-2 grid border-t border-border/60 pt-1.5">
            <Menu>
              <MenuTrigger render={<Button variant="ghost-muted" size="xs" />}>
                <ClockSnoozeIcon className="size-4" />
                <span className="me-auto ms-1">
                  <T>Dismiss notice</T>
                </span>
                <ChevronDownIcon />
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

function PressureDetails(props: {
  readonly strained: ReadonlyArray<Strained>;
  readonly only: Strained | null;
  readonly fullTitle: string;
}) {
  const m = useMessages();
  const { strained, only, fullTitle } = props;
  const kinds =
    only?.kinds ??
    HOST_PRESSURE_KINDS.filter((kind) => strained.some((entry) => entry.kinds.includes(kind)));
  return (
    <div className="flex flex-col gap-3 pt-1">
      {kinds.map((kind) => {
        const explanation = hostPressureExplanation(kind, only?.pressure ?? null, formatBytes);
        return (
          <div key={kind} className="flex items-start gap-2">
            <TriangleAlertIcon className="size-4 shrink-0 text-warning-foreground" />
            <div className="min-w-0">
              <PopoverTitle>
                <span className="wrap-anywhere leading-4">
                  {kinds.length === 1 ? fullTitle : m(hostPressureTitle(kind, only?.label ?? null))}
                </span>
              </PopoverTitle>
              {explanation === null ? null : (
                <p className="mt-1 text-xs text-pretty text-muted-foreground">{m(explanation)}</p>
              )}
            </div>
          </div>
        );
      })}
      {only ? (
        <AgentList environmentId={only.environmentId} pressure={only.pressure} />
      ) : (
        <div className="flex flex-col gap-2">
          {strained.map((entry) => (
            <section key={entry.environmentId}>
              <div className="flex items-center gap-2 text-xs font-semibold">
                <MonitorIcon className="size-4 shrink-0 text-muted-foreground" />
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
      )}
    </div>
  );
}

function AgentList(props: {
  readonly environmentId: EnvironmentId;
  readonly pressure: HostPressure;
}) {
  const rankedBy = hostPressureRanking(props.pressure);
  if (props.pressure.heaviestAgents.length === 0) return null;
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-y-0.5">
      {props.pressure.heaviestAgents.map((agent, index) => (
        <HostPressureAgentRow
          key={agent.threadId ?? `${agent.agent}:${index}`}
          environmentId={props.environmentId}
          agent={agent}
          rankedBy={rankedBy}
        />
      ))}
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

function HostPressureAgentRow(props: {
  readonly environmentId: EnvironmentId;
  readonly agent: HostPressureAgent;
  readonly rankedBy: "memory" | "cpu";
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const threadId = props.agent.threadId;
  const threadRef = threadId === null ? null : scopeThreadRef(props.environmentId, threadId);
  const thread = useQuietThreadShell(threadRef);
  const forceStop = useForceStopThread(props.environmentId);
  const reportsBlockers = hostReportsMoveBlockers(useServerConfigs().get(props.environmentId));
  const canMove =
    useAtomValue(canMoveThreadsAtom(props.environmentId)) &&
    reportsBlockers &&
    thread !== null &&
    threadCanMoveNow(thread);
  const stopping = threadId !== null && forceStop.stoppingThreadId === threadId;
  const name =
    thread?.title ??
    (threadId === null ? gt`${{ agent: props.agent.agent }} (shared)` : props.agent.agent);
  return (
    <li className="col-span-full grid min-h-6 grid-cols-subgrid items-center text-xs pointer-coarse:min-h-11">
      {threadRef === null ? (
        <span className="wrap-anywhere text-muted-foreground">{name}</span>
      ) : (
        <span className="flex min-w-0 *:max-w-full">
          <SharedTooltipTrigger
            label={name}
            render={
              <InlineButton
                onClick={() =>
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(threadRef),
                  })
                }
              />
            }
          >
            <span className="line-clamp-2 text-start whitespace-normal wrap-anywhere">{name}</span>
          </SharedTooltipTrigger>
        </span>
      )}
      <span className="ms-2 text-end whitespace-nowrap text-muted-foreground tabular-nums">
        {hostPressureAgentUsage(gt, props.agent, props.rankedBy)}
      </span>
      {threadRef !== null && (canMove || forceStop.canForceStop) ? (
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
                {forceStop.canForceStop ? (
                  <MenuItem
                    variant="destructive"
                    disabled={stopping}
                    onClick={() =>
                      void forceStop.forceStopThread(
                        threadRef.threadId,
                        thread?.latestRun?.status === "queued"
                          ? undefined
                          : thread?.latestRun?.runId,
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
      ) : null}
    </li>
  );
}
