import {
  nextPoolReset,
  poolSources,
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
} from "./ThreadDetailsUsage.logic";
import { limitsNotice, formatDuration } from "@supaterm/shared/usageLimitsCopy";
import { msg, useGT, useMessages } from "gt-react";
import { AuthProvidersManageScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@supaterm/contracts/providerUsageLimits";
import type { ServerProvider } from "@supaterm/contracts/server";
import { ChevronDownIcon, TrendingUpIcon } from "@supaterm/icons";
import {
  type LimitPoolWindow,
  type LimitPace,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@supaterm/shared/usageLimits";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import { useRef, useState, type RefObject } from "react";
import { Link } from "@tanstack/react-router";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { UsageAccessDialog } from "../usage/UsageAccessDialog";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_BORDERLESS_INSET_CLASS,
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_GRID_ROW_CLASS,
} from "./threadDetailsPanelStyles";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

const CollapsedLimitGroups = Schema.Record(Schema.String, Schema.Boolean);

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

type UsageTone = "error" | "warning" | null;

export interface ThreadDetailsLimitsInput {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly model: string | null;
}

function limitTone(left: number, ahead: boolean): UsageTone {
  if (left <= 10) return "error";
  if (left <= 20 || ahead) return "warning";
  return null;
}

function limitValueColor(tone: UsageTone) {
  return tone === "error"
    ? "text-error-foreground"
    : tone === "warning"
      ? "text-warning-foreground"
      : "text-foreground";
}

function openUsageLimits() {
  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
}

function limitReading(window: ServerProviderUsageWindow, now: number, showUsed: boolean) {
  const left = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(left, showUsed);
  const pace = paceOf(window, now);
  const timeLeft = paceRemainingPercent(window, now);
  const ahead =
    pace === "ahead" && left > 0 && timeLeft !== null && left < timeLeft && timeLeft < 100;
  return { window, left, displayed, pace, timeLeft, ahead, tone: limitTone(left, ahead) };
}

/**
 * The selected provider's limit windows under one collapsible provider row; the context window
 * has its own row in the card.
 */
export function ThreadDetailsLimits({
  environmentId,
  providerInstanceId,
  providers,
  sources,
  model,
}: ThreadDetailsLimitsInput & { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const [collapsed, setCollapsed] = useLocalStorage(
    `supaterm:thread-details:collapsed-limits:${JSON.stringify([environmentId, providerInstanceId])}`,
    {},
    CollapsedLimitGroups,
  );
  const limitsRef = useRef<HTMLDivElement>(null);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(providerInstanceId, sources);
  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  if (!resolved && !quotas.length) return null;
  const limits = resolved?.kind === "instance" ? resolved.limits : undefined;
  const notice = limits && limitsNotice(limits, m);
  const windows =
    resolved?.kind === "pool" ? resolved.windows : notice ? [] : (limits?.windows ?? []);
  const rows = [
    ...windows.map((window) => ({
      key: JSON.stringify([window.kind, window.id]),
      window,
      accountLabel: undefined,
      driver: "members" in window ? window.members[0]?.account.driver : provider?.driver,
    })),
    ...quotas.map((quota) => ({ ...quota, driver: provider?.driver })),
  ];
  const groups = Arr.groupBy(rows, ({ driver, accountLabel }) =>
    accountLabel === undefined ? (driver ?? "") : JSON.stringify([driver, accountLabel]),
  );

  return (
    <ThreadDetailsSection
      headingId="thread-details-limits-heading"
      title={gt({ context: "thread details section heading" })`Usage`}
      showHeading={false}
      data-thread-details-compact-rows={
        limits?.needsUsageAccess || rows.length === 0 ? true : undefined
      }
    >
      <div
        ref={limitsRef}
        className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 gap-y-1 text-xs"
      >
        {limits?.needsUsageAccess && providerInstanceId !== null ? (
          <UsageAccessRow
            environmentId={environmentId}
            instanceId={providerInstanceId}
            providers={providers}
          />
        ) : notice && !quotas.length ? (
          <UsageStatusRow
            label={gt({ context: "usage limits row label" })`Limits`}
            value={gt`Unavailable`}
            description={notice}
          />
        ) : null}
        {Object.entries(groups).map(([groupKey, group]) => {
          const { driver, accountLabel, window: first } = group[0];
          const label =
            (driver === provider?.driver &&
              !("members" in first) &&
              provider?.displayName?.trim()) ||
            (driver ? (providerClients.get(driver)?.label ?? driver) : gt`Usage limits`);
          const readings = group.map(({ key, window }) => ({
            key,
            reading:
              "members" in window
                ? poolReading(window, now, showUsed)
                : limitReading(window, now, showUsed),
          }));
          const weeklyReadings = readings.filter(
            ({ reading: { window } }) =>
              window.kind === "weekly" &&
              (accountLabel !== undefined || driver !== "claudeAgent" || window.id === "seven_day"),
          );
          const weekly = weeklyReadings[0]?.reading;
          const summary = weekly
            ? weeklyReadings.slice(0, 1)
            : readings.length > 3
              ? readings.slice(0, 2)
              : readings;
          const overflow = (weekly ? weeklyReadings : readings).length - summary.length;
          return (
            <Collapsible
              key={groupKey}
              open={!(collapsed[groupKey] ?? Boolean(weekly))}
              onOpenChange={(open) =>
                setCollapsed((current) => ({ ...current, [groupKey]: !open }))
              }
              className="col-span-3 min-w-0"
            >
              <CollapsibleTrigger render={<ThreadDetailsControl />} className="group/limits">
                {driver ? (
                  <ProviderInstanceIcon
                    driverKind={driver}
                    displayName={label}
                    iconClassName="size-4"
                  />
                ) : null}
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate">{label}</span>
                  {accountLabel ? (
                    <span dir="auto" className="truncate text-xs font-normal text-muted-foreground">
                      {accountLabel}
                    </span>
                  ) : null}
                  {weekly ? (
                    <span className="truncate text-xs font-normal text-muted-foreground group-aria-expanded/limits:hidden">
                      {weekly.window.label}
                    </span>
                  ) : null}
                </span>
                <span className="ms-auto flex shrink-0 items-center gap-2">
                  <span
                    className={cn(
                      "flex items-center text-xs tabular-nums group-aria-expanded/limits:hidden",
                      weekly ? "gap-1.5" : "gap-3",
                    )}
                  >
                    {summary.map(({ key, reading: { window, displayed, tone } }) => (
                      <span key={key} className={limitValueColor(tone)}>
                        {weekly ? null : <span className="sr-only">{window.label} </span>}
                        {displayed}%
                      </span>
                    ))}
                    {overflow > 0 ? (
                      <span className="text-muted-foreground">+{overflow}</span>
                    ) : null}
                  </span>
                  <span className="sr-only group-aria-expanded/limits:hidden">
                    {showUsed
                      ? gt({ context: "consumed usage" })`Used`
                      : gt({ context: "remaining usage" })`Left`}
                  </span>
                  <ChevronDownIcon
                    aria-hidden
                    className={cn(
                      THREAD_DETAILS_PANEL_CHEVRON_CLASS,
                      "-rotate-90 transition-transform group-aria-expanded/limits:rotate-0 motion-reduce:transition-none rtl:group-aria-[expanded=false]/limits:rotate-90",
                    )}
                  />
                </span>
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <div
                  className={cn(
                    "flex flex-wrap gap-x-3 gap-y-1 pt-0.5",
                    THREAD_DETAILS_PANEL_BORDERLESS_INSET_CLASS,
                  )}
                >
                  {readings.map(({ key, reading }) => (
                    <LimitRow
                      key={key}
                      anchor={limitsRef}
                      reading={reading}
                      now={now}
                      showUsed={showUsed}
                    />
                  ))}
                </div>
              </CollapsiblePanel>
            </Collapsible>
          );
        })}
      </div>
    </ThreadDetailsSection>
  );
}

function poolReading(pool: LimitPoolWindow, now: number, showUsed: boolean) {
  const reset = nextPoolReset(pool, now);
  const { hubs } = poolSources(pool);
  return limitReading(
    {
      id: pool.id,
      label: [...hubs, pool.label].join(" · "),
      kind: pool.kind,
      usedPercent: pool.usedPercent,
      ...(reset ? { resetsAt: new Date(reset.at).toISOString() } : {}),
    },
    now,
    showUsed,
  );
}

function LimitRow({
  anchor,
  reading,
  now,
  showUsed,
}: {
  readonly anchor: RefObject<HTMLDivElement | null>;
  readonly reading: ReturnType<typeof limitReading>;
  readonly now: number;
  readonly showUsed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { window, left, displayed, pace, timeLeft, ahead, tone } = reading;
  const tick = timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed);
  const resetAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  const details = [
    pace && timeLeft !== null
      ? `${m(PACE_LABEL[pace])} · ${gt`${{ timeLeft }}% of the window left`}`
      : null,
    window.resetsAt && resetAt > now
      ? gt`Resets in ${{ duration: formatDuration(resetAt - now, m) }} · ${{ time: formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m) }}`
      : null,
  ].filter((detail) => detail !== null);
  const title = showUsed
    ? gt`${{ label: window.label }}: ${{ used: displayed }}% used`
    : gt`${{ label: window.label }}: ${{ left }}% left`;
  const wide = window.label.length > 9 || window.label.includes("·");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/usage"
            onClick={openUsageLimits}
            aria-label={[title, ...details].join(". ")}
            className={cn(
              "relative isolate flex min-h-8 min-w-[min(7rem,100%)] grow items-center justify-between gap-1 rounded-md px-2 py-1 text-foreground/80 outline-none hover:text-foreground hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-black/[0.06] data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:active:bg-white/[0.12] dark:data-popup-open:bg-white/[0.08]",
              wide ? "basis-full" : "basis-[45%]",
            )}
          />
        }
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit] bg-foreground/[0.035] dark:bg-foreground/[0.055]"
        >
          <span
            className={cn(
              "absolute inset-y-0 start-0",
              tone === "error"
                ? "bg-error/15"
                : tone === "warning"
                  ? "bg-warning/15"
                  : "bg-foreground/10",
            )}
            style={{ width: `${displayed}%` }}
          />
          {tick !== null ? (
            <span
              className="absolute inset-y-0 w-px border-y-5 border-foreground/50"
              style={{ insetInlineStart: `clamp(3px, ${tick}%, calc(100% - 4px))` }}
            />
          ) : null}
        </span>
        <span className="min-w-0 wrap-anywhere">{window.label}</span>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-0.5 font-medium tabular-nums",
            limitValueColor(tone),
            tone && "light:brightness-85",
          )}
        >
          {ahead ? <TrendingUpIcon className="size-3" aria-hidden /> : null}
          {displayed}%
        </span>
      </TooltipTrigger>
      <TooltipPopup anchor={anchor} side="left" sideOffset={16}>
        <div className="flex flex-col gap-0.5 text-muted-foreground">
          <span className="text-foreground">{title}</span>
          {details.map((detail) => (
            <span key={detail}>{detail}</span>
          ))}
          <span>{gt`Open usage`}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

/** Limits that need Supaterm to read the agent's sign-in, which the user has not allowed yet. */
function UsageAccessRow({
  environmentId,
  instanceId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly providers: readonly ServerProvider[];
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const canAnswer = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (provider === undefined) return null;
  return (
    <>
      <div className={THREAD_DETAILS_PANEL_GRID_ROW_CLASS}>
        <span className="text-muted-foreground">
          {gt({ context: "usage limits row label" })`Limits`}
        </span>
        <span className="col-span-2 text-end">
          {canAnswer ? (
            <Button size="micro" variant="outline" onClick={() => setOpen(true)}>
              {gt({ context: "allow reading an agent's usage limits" })`Set up`}
            </Button>
          ) : (
            <span className="text-muted-foreground">{gt`Unavailable`}</span>
          )}
        </span>
      </div>
      {open ? (
        <UsageAccessDialog
          prompts={[
            {
              environmentId,
              environmentLabel: "",
              instanceId,
              driver: provider.driver,
            },
          ]}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}

/** A text-only row that explains why limits are missing and opens the usage page. */
function UsageStatusRow({
  label,
  value,
  description,
}: {
  readonly label: string;
  readonly value: string;
  readonly description: string;
}) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/usage"
            onClick={openUsageLimits}
            aria-label={[gt`${{ label }}: ${{ value }}`, description].join(". ")}
            className={cn(
              THREAD_DETAILS_PANEL_GRID_ROW_CLASS,
              "cursor-pointer rounded-lg outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]",
            )}
          />
        }
      >
        <span className="max-w-28 truncate text-muted-foreground">{label}</span>
        <span className="col-span-2 text-end text-muted-foreground tabular-nums">{value}</span>
      </TooltipTrigger>
      {/* Rows sit 8px inside the card; clear its edge instead of overlapping it. */}
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-0.5">
          <span className="text-foreground">{description}</span>
          <span className="text-muted-foreground">{gt`Open usage`}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
