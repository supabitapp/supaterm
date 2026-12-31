import { ResizableDetails } from "./ThreadDetailsMotion";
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
import {
  accountLimitTable,
  type LimitTable,
  type LimitTone,
  type LimitWindowReading,
  windowLimitTable,
} from "@supaterm/client-runtime/usage-limit-table";
import {
  type LimitPoolWindow,
  type LimitPace,
  usageLimitDisplayPercent,
} from "@supaterm/shared/usageLimits";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";

import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { UsageAccessDialog } from "../usage/UsageAccessDialog";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadDetailsMoreButton } from "./ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_BORDERLESS_INSET_CLASS,
  THREAD_DETAILS_PANEL_GRID_ROW_CLASS,
  THREAD_DETAILS_PANEL_ROW_HEIGHT_CLASS,
  THREAD_DETAILS_PANEL_TEXT_CLASS,
} from "./threadDetailsPanelStyles";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

const MAX_ROWS = 6;
const PREVIEW_ROWS = 4;

const LIMIT_LINK_CLASS =
  "cursor-pointer rounded-lg outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]";

const LIMIT_STATUS_ROW_CLASS = `flex h-6 items-center justify-between gap-3 ${THREAD_DETAILS_PANEL_BORDERLESS_INSET_CLASS}`;

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

export interface ThreadDetailsLimitsInput {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly model: string | null;
}

function limitValueColor(tone: LimitTone) {
  return tone === "error"
    ? "text-[color-mix(in_oklab,var(--error-foreground)_35%,var(--contrast-muted-foreground))]"
    : tone === "warning"
      ? "text-[color-mix(in_oklab,var(--warning-foreground)_35%,var(--contrast-muted-foreground))]"
      : null;
}

function openUsageLimits() {
  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
}

/** The selected provider's limits; the context window has its own row in the card. */
export function ThreadDetailsLimits({
  environmentId,
  providerInstanceId,
  providers,
  sources,
  model,
}: ThreadDetailsLimitsInput & { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(providerInstanceId, sources).filter(
    (account) => account.windows.length > 0,
  );
  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  if (!resolved && !quotas.length) return <ResizableDetails />;
  const limits = resolved?.kind === "instance" ? resolved.limits : undefined;
  const notice = limits && limitsNotice(limits, m);
  const instanceLabel = provider?.displayName?.trim();
  const [quota] = quotas;
  const tables = [
    ...(resolved?.kind === "pool" ? resolved.pools : []).map(({ driver, windows }) => ({
      key: `pool:${driver}`,
      driver,
      label: undefined,
      source: [...new Set(windows.flatMap((window) => poolSources(window).hubs))].join(", "),
      table: windowLimitTable(
        windows.map((window) => poolWindow(window, now)),
        now,
      ),
    })),
    ...(limits && !notice && limits.windows.length > 0
      ? [
          {
            key: "instance",
            driver: provider?.driver,
            label: instanceLabel,
            source: undefined,
            table: windowLimitTable(limits.windows, now),
          },
        ]
      : []),
    ...(quota
      ? [
          {
            key: "quotas",
            driver: provider?.driver,
            label: instanceLabel,
            source: quotas.length === 1 ? quota.label : undefined,
            table:
              quotas.length === 1
                ? windowLimitTable(quota.windows, now)
                : accountLimitTable(quotas, now),
          },
        ]
      : []),
  ];

  const section = (
    <ThreadDetailsSection
      headingId="thread-details-limits-heading"
      title={gt({ context: "thread details section heading" })`Usage`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="flex flex-col gap-1 text-xs">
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
        {tables.map(({ key, driver, label, source, table }) => (
          <LimitTableView
            key={key}
            driver={driver}
            label={
              label || (driver ? (providerClients.get(driver)?.label ?? driver) : gt`Usage limits`)
            }
            source={source || null}
            table={table}
            now={now}
          />
        ))}
      </div>
    </ThreadDetailsSection>
  );
  return <ResizableDetails>{section}</ResizableDetails>;
}

function poolWindow(pool: LimitPoolWindow, now: number): ServerProviderUsageWindow {
  const reset = nextPoolReset(pool, now);
  return {
    id: pool.id,
    label: pool.label,
    kind: pool.kind,
    usedPercent: pool.usedPercent,
    ...(reset ? { resetsAt: new Date(reset.at).toISOString() } : {}),
  };
}

function LimitTableView({
  driver,
  label,
  source,
  table,
  now,
}: {
  readonly driver: ServerProvider["driver"] | undefined;
  readonly label: string;
  readonly source: string | null;
  readonly table: LimitTable;
  readonly now: number;
}) {
  const gt = useGT();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const [expanded, setExpanded] = useState(false);
  const { columns, rows } = table;
  const overflow = rows.length > MAX_ROWS ? rows.length - PREVIEW_ROWS : 0;
  const visible = overflow > 0 && !expanded ? rows.slice(0, PREVIEW_ROWS) : rows;
  return (
    <div role="group" aria-label={[label, source].filter(Boolean).join(" · ")}>
      <div
        className={cn(
          "grid gap-x-2.5",
          columns.length > 1
            ? "grid-cols-[minmax(0,1fr)_auto_auto_auto]"
            : "grid-cols-[minmax(0,1fr)_auto_auto]",
        )}
      >
        <div
          aria-hidden
          className={cn(
            THREAD_DETAILS_PANEL_GRID_ROW_CLASS,
            "text-2xs font-medium text-muted-foreground",
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            {driver ? (
              <ProviderInstanceIcon
                driverKind={driver}
                displayName={label}
                iconClassName="size-3.5"
              />
            ) : null}
            <span dir="auto" className="truncate">
              {source ?? label}
            </span>
          </span>
          {columns.map((column) => (
            <span key={column.key} className="max-w-16 truncate text-end">
              {column.label ??
                (showUsed
                  ? gt({ context: "consumed usage" })`Used`
                  : gt({ context: "remaining usage" })`Left`)}
            </span>
          ))}
          <span className="text-end">
            {rows.some((row) => row.resetsAt !== null)
              ? gt({ context: "column of times until each usage limit refills" })`Resets`
              : null}
          </span>
        </div>
        {visible.map((row) => (
          <LimitTableRow key={row.key} row={row} now={now} showUsed={showUsed} />
        ))}
      </div>
      {overflow > 0 ? (
        <ThreadDetailsMoreButton
          expanded={expanded}
          remaining={overflow}
          onToggle={() => setExpanded(!expanded)}
        />
      ) : null}
    </div>
  );
}

function LimitValue({
  reading,
  showUsed,
}: {
  readonly reading: LimitWindowReading | null;
  readonly showUsed: boolean;
}) {
  return reading ? (
    <span className={cn("text-end", limitValueColor(reading.tone))}>
      {usageLimitDisplayPercent(reading.left, showUsed)}%
    </span>
  ) : (
    <span className="text-end text-muted-foreground">–</span>
  );
}

function LimitTableRow({
  row,
  now,
  showUsed,
}: {
  readonly row: LimitTable["rows"][number];
  readonly now: number;
  readonly showUsed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { label, accountName, cells, override, spent, resetsAt, readings } = row;
  const details = readings.map(({ window, left, pace, timeLeft, resetsAt: readingResetsAt }) => ({
    key: window.id,
    title: showUsed
      ? gt`${{ label: window.label }}: ${{ used: usageLimitDisplayPercent(left, true) }}% used`
      : gt`${{ label: window.label }}: ${{ left }}% left`,
    lines: [
      pace && timeLeft !== null
        ? `${m(PACE_LABEL[pace])} · ${gt`${{ timeLeft }}% of the window left`}`
        : null,
      window.resetsAt && readingResetsAt !== null
        ? gt`Resets in ${{ duration: formatDuration(readingResetsAt - now, m) }} · ${{ time: formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m) }}`
        : null,
    ].filter((line) => line !== null),
  }));
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/usage"
            onClick={openUsageLimits}
            aria-label={[
              ...(accountName ? [accountName] : []),
              ...details.flatMap(({ title, lines }) => [title, ...lines]),
            ].join(". ")}
            className={cn(
              THREAD_DETAILS_PANEL_GRID_ROW_CLASS,
              THREAD_DETAILS_PANEL_ROW_HEIGHT_CLASS,
              THREAD_DETAILS_PANEL_TEXT_CLASS,
              LIMIT_LINK_CLASS,
              "tabular-nums",
            )}
          />
        }
      >
        <span dir="auto" className={cn("truncate", spent && "text-muted-foreground")}>
          {label}
        </span>
        {override ? (
          <span
            className={cn(
              "max-w-28 truncate text-end",
              limitValueColor(override.tone),
              cells.length > 1 && "col-span-2",
            )}
          >
            {override.window.label} {usageLimitDisplayPercent(override.left, showUsed)}%
          </span>
        ) : (
          cells.map(({ key, reading }) => (
            <LimitValue key={key} reading={reading} showUsed={showUsed} />
          ))
        )}
        <span
          className={cn(
            "text-end font-normal whitespace-nowrap",
            !spent && "text-muted-foreground",
          )}
        >
          {resetsAt === null ? null : formatDuration(resetsAt - now, m)}
        </span>
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-1.5 text-muted-foreground tabular-nums">
          {accountName ? (
            <span dir="auto" className="text-foreground">
              {accountName}
            </span>
          ) : null}
          {details.map(({ key, title, lines }) => (
            <div key={key} className="flex flex-col gap-0.5">
              <span className="text-foreground">{title}</span>
              {lines.map((line) => (
                <span key={line}>{line}</span>
              ))}
            </div>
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
      <div className={LIMIT_STATUS_ROW_CLASS}>
        <span className="text-muted-foreground">
          {gt({ context: "usage limits row label" })`Limits`}
        </span>
        <span>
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
            className={cn(LIMIT_STATUS_ROW_CLASS, LIMIT_LINK_CLASS)}
          />
        }
      >
        <span className="max-w-28 truncate text-muted-foreground">{label}</span>
        <span className="text-muted-foreground">{value}</span>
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
