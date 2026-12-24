import type { DeviceHostSummary, DeviceSummary } from "@supaterm/contracts/device";
import { PlayIcon, PowerIcon, SearchIcon, SmartphoneIcon, TabletIcon } from "@supaterm/icons";
import { T, useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { DiscoveryList } from "~/components/ui/discovery-list";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { isImeComposing } from "~/lib/imeComposition";
import { platformName } from "./DeviceSetup";

export const deviceKey = (device: Pick<DeviceSummary, "hostId" | "id">) =>
  `${device.hostId}\u0000${device.id}`;

export function DeviceList(props: {
  readonly devices: readonly DeviceSummary[];
  readonly hosts: readonly DeviceHostSummary[];
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly isStopping: (device: DeviceSummary) => boolean;
  readonly onSelect: (device: DeviceSummary) => void;
  readonly onStop: (devices: readonly DeviceSummary[]) => void;
  readonly onRefresh: () => Promise<unknown>;
  readonly footer: ReactNode;
}) {
  const gt = useGT();
  const { query } = props;
  const [refreshing, setRefreshing] = useState(false);
  const hostLabels = new Map(props.hosts.map((host) => [host.id, host.label]));
  const hostLabel = ({ hostId }: Pick<DeviceSummary, "hostId">) =>
    hostLabels.get(hostId) ?? gt`Device host`;

  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = props.devices.filter((device) => {
    const text = `${device.name} ${runtimeLabel(device)} ${hostLabel(device)}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const running = matches.filter((device) => device.booted).toSorted(byName);
  const stoppable = running.filter((device) => !device.physical);
  const groups = groupByRuntime(
    matches.filter((device) => !device.booted),
    props.hosts,
  );

  return (
    <div className="flex size-full min-h-0 flex-col text-sm">
      <div className="scrollbar-gutter-both shrink-0 overflow-hidden px-5 pt-5 pb-3">
        <div className="mx-auto flex w-full max-w-xl items-center gap-2">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              size="sm"
              value={query}
              aria-label={gt`Search devices`}
              placeholder={gt`Search devices`}
              onChange={(event) => props.onQueryChange(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (isImeComposing(event) || event.key !== "Escape" || query === "") return;
                event.preventDefault();
                event.stopPropagation();
                props.onQueryChange("");
              }}
            />
          </InputGroup>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  disabled={refreshing}
                  aria-label={gt`Refresh devices`}
                  onClick={() => {
                    setRefreshing(true);
                    void props.onRefresh().finally(() => setRefreshing(false));
                  }}
                />
              }
            >
              <RefreshIcon refreshing={refreshing} />
            </TooltipTrigger>
            <TooltipPopup>
              <T>Refresh devices</T>
            </TooltipPopup>
          </Tooltip>
        </div>
      </div>
      <div className="scrollbar-gutter-both min-h-0 flex-1 scroll-pt-8 overflow-y-auto px-5 pb-8">
        <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
          {running.length > 0 ? (
            <section>
              <SectionHeader
                title={gt({ context: "device state" })`Running`}
                action={
                  terms.length === 0 && stoppable.length > 1 ? (
                    <Button
                      variant="ghost-muted"
                      size="xs"
                      disabled={stoppable.every(props.isStopping)}
                      onClick={() =>
                        props.onStop(stoppable.filter((device) => !props.isStopping(device)))
                      }
                    >
                      <T>Stop all devices</T>
                    </Button>
                  ) : null
                }
              />
              <DiscoveryList>
                {running.map((device) => (
                  <RunningDeviceRow
                    key={deviceKey(device)}
                    device={device}
                    hostLabel={hostLabel(device)}
                    stopping={props.isStopping(device)}
                    onOpen={() => props.onSelect(device)}
                    onStop={() => props.onStop([device])}
                  />
                ))}
              </DiscoveryList>
            </section>
          ) : null}
          {groups.map((group) => (
            <section key={group.key}>
              <SectionHeader title={group.runtime} detail={hostLabel(group)} />
              <ul className="-mx-2">
                {group.devices.map((device) => (
                  <li key={deviceKey(device)}>
                    <StoppedDeviceRow
                      device={device}
                      stopping={props.isStopping(device)}
                      onStart={() => props.onSelect(device)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {matches.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center text-muted-foreground">
              <p className="max-w-full break-words">{gt`No devices match “${{ query: query.trim() }}”.`}</p>
              <Button variant="outline" size="sm" onClick={() => props.onQueryChange("")}>
                <T>Clear search</T>
              </Button>
            </div>
          ) : null}
          {props.footer}
        </div>
      </div>
    </div>
  );
}

function SectionHeader(props: {
  readonly title: string;
  readonly detail?: string;
  readonly action?: ReactNode;
}) {
  return (
    <div className="sticky top-0 z-10 flex h-8 items-center gap-2 bg-background text-xs">
      <h3 className="shrink-0 font-medium text-foreground tabular-nums">{props.title}</h3>
      {props.detail ? (
        <span dir="auto" className="min-w-0 truncate text-muted-foreground">
          {props.detail}
        </span>
      ) : null}
      {props.action ? <div className="ms-auto shrink-0">{props.action}</div> : null}
    </div>
  );
}

function RunningDeviceRow(props: {
  readonly device: DeviceSummary;
  readonly hostLabel: string;
  readonly stopping: boolean;
  readonly onOpen: () => void;
  readonly onStop: () => void;
}) {
  const gt = useGT();
  const { device } = props;
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <DeviceIcon device={device} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span dir="auto" className="truncate font-medium text-foreground">
          {device.name}
        </span>
        <span className="truncate text-xs text-muted-foreground tabular-nums">
          {runtimeLabel(device)} · <bdi>{props.hostLabel}</bdi>
          {device.physical
            ? ` · ${gt({ context: "physical device, not a simulator" })`Physical`}`
            : null}
        </span>
      </div>
      {device.physical ? null : (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-sm"
                disabled={props.stopping}
                aria-label={gt`Stop ${{ name: device.name }}`}
                onClick={props.onStop}
              />
            }
          >
            {props.stopping ? <Spinner size="xs" /> : <PowerIcon />}
          </TooltipTrigger>
          <TooltipPopup>{gt({ context: "verb, powers off a running device" })`Stop`}</TooltipPopup>
        </Tooltip>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={props.stopping}
        aria-label={gt`Open ${{ name: device.name }}`}
        onClick={props.onOpen}
      >
        {gt({ context: "verb, opens a running device" })`Open`}
      </Button>
    </div>
  );
}

function StoppedDeviceRow(props: {
  readonly device: DeviceSummary;
  readonly stopping: boolean;
  readonly onStart: () => void;
}) {
  const gt = useGT();
  const { device } = props;
  return (
    <button
      type="button"
      aria-label={gt`Start ${{ name: device.name }}`}
      aria-description={
        device.physical ? gt({ context: "physical device, not a simulator" })`Physical` : undefined
      }
      disabled={props.stopping}
      onClick={props.onStart}
      className="group flex h-9 w-full cursor-pointer items-center gap-3 rounded-lg px-2 text-start outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-accent disabled:pointer-events-none disabled:opacity-64 pointer-coarse:h-11"
    >
      <DeviceIcon device={device} />
      <span dir="auto" className="min-w-0 truncate text-foreground">
        {device.name}
      </span>
      {device.physical ? (
        <span className="shrink-0 text-xs text-muted-foreground">
          {gt({ context: "physical device, not a simulator" })`Physical`}
        </span>
      ) : null}
      <span className="ms-auto flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground">
        <span className="opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
          {gt({ context: "verb, boots a device" })`Start`}
        </span>
        <PlayIcon className="size-3.5" />
      </span>
    </button>
  );
}

function DeviceIcon({ device }: { readonly device: DeviceSummary }) {
  const Icon = /(^|[^a-z])(ipad|tablet|tab)([^a-z]|$)/i.test(device.name)
    ? TabletIcon
    : SmartphoneIcon;
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

function runtimeLabel({ platform, version }: DeviceSummary) {
  const name = platformName(platform);
  return version.startsWith(name) ? version : `${name} ${version}`.trim();
}

const compareText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const byName = (a: DeviceSummary, b: DeviceSummary) => compareText(a.name, b.name);

function groupByRuntime(devices: readonly DeviceSummary[], hosts: readonly DeviceHostSummary[]) {
  const hostIndex = ({ hostId }: DeviceSummary) => hosts.findIndex((host) => host.id === hostId);
  const sorted = devices.toSorted(
    (a, b) =>
      Number(a.platform === "android") - Number(b.platform === "android") ||
      hostIndex(a) - hostIndex(b) ||
      compareText(runtimeLabel(b), runtimeLabel(a)) ||
      byName(a, b),
  );
  const groups = new Map<
    string,
    { key: string; runtime: string; hostId: DeviceSummary["hostId"]; devices: DeviceSummary[] }
  >();
  for (const device of sorted) {
    const runtime = runtimeLabel(device);
    const key = `${device.hostId}\u0000${runtime}`;
    const group = groups.get(key);
    if (group) group.devices.push(device);
    else groups.set(key, { key, runtime, hostId: device.hostId, devices: [device] });
  }
  return [...groups.values()];
}
