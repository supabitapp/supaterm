import { normalizeProviderAccentColor } from "@supaterm/client-runtime/state/provider-instance-display";
import type { UsageLimitSourceSnapshot } from "@supaterm/contracts";
import {
  type LimitPool,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@supaterm/shared/usageLimits";
import type { LedgerCell, LedgerRow } from "@supaterm/shared/usageLimitLedger";
import {
  formatResetsIn,
  ledgerBalance,
  ledgerCellTimes,
  ledgerCountdown,
  ledgerSourceLabel,
  ledgerStatus,
  ledgerTable,
} from "@supaterm/shared/usageLimitsCopy";
import { GlobeIcon, LockIcon, TrendingUpIcon, TriangleAlertIcon } from "@supaterm/icons";
import { useGT, useMessages } from "gt-react";
import type { CSSProperties, ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ResetCredits, barColor } from "./UsageLimits";

function QuotaMeter({
  value,
  fill,
  locked = 0,
  tick = null,
}: {
  readonly value: number;
  readonly fill: string;
  readonly locked?: number;
  readonly tick?: number | null;
}) {
  return (
    <div className="relative h-1.25 rounded-full bg-foreground/10" aria-hidden>
      <div
        className="absolute inset-y-0 start-0 rounded-full"
        style={{ width: `${value}%`, backgroundColor: fill }}
      />
      {locked > 0 && (
        <div
          className="absolute inset-y-0 rounded-full"
          style={{
            insetInlineStart: `${value}%`,
            width: `${locked}%`,
            backgroundImage: `repeating-linear-gradient(135deg, transparent 0 3px, ${fill} 3px 4px)`,
          }}
        />
      )}
      {tick !== null && (
        <span
          className="absolute -inset-y-0.5 w-px bg-foreground ring-1 ring-background"
          style={{ insetInlineStart: `clamp(1px,${tick}%,calc(100% - 1px))` }}
        />
      )}
    </div>
  );
}

function QuotaSection({
  children,
  columns,
  tableLabel,
  footer,
}: {
  readonly children: ReactNode;
  readonly columns: number;
  readonly tableLabel?: string;
  readonly footer?: ReactNode;
}) {
  return (
    <section
      className={cn(
        "min-w-0 rounded-xl border border-border/80",
        columns <= 4 && "@container/ledger",
      )}
    >
      <div
        role={tableLabel ? "table" : undefined}
        aria-label={tableLabel}
        className="grid grid-cols-1 gap-x-3 px-4 text-xs tabular-nums [overflow-wrap:anywhere] @2xl/ledger:grid-cols-(--ledger-columns) @4xl/ledger:gap-x-7"
        style={
          {
            "--ledger-columns": `minmax(9rem, 20%) repeat(${columns}, minmax(0, 1fr))`,
          } as CSSProperties
        }
      >
        {children}
      </div>
      {footer}
    </section>
  );
}

const quotaHeader =
  "sticky top-0 z-10 col-span-full -mx-4 grid grid-cols-subgrid items-center rounded-t-xl border-b bg-muted px-4 py-2 font-medium text-muted-foreground";
const quotaRow =
  "col-span-full grid grid-cols-subgrid items-start gap-y-3 border-b border-border/65 py-3 last:border-b-0 @2xl/ledger:py-2.5";

export function HttpQuotaLedger({
  source,
  now,
}: {
  readonly source: UsageLimitSourceSnapshot;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  return (
    <QuotaSection columns={1}>
      <div className={quotaHeader}>
        <h2 className="col-span-full flex items-center gap-2 text-sm font-semibold text-foreground">
          <GlobeIcon aria-hidden className="size-5 shrink-0" />
          {source.label}
        </h2>
      </div>
      {source.quotaAccounts?.map((account) => (
        <div key={account.id} className={quotaRow}>
          <h3 className="text-sm font-medium">{account.label}</h3>
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-x-7 gap-y-3">
            {account.windows.map((window) => {
              const remaining = remainingPercent(window);
              const value = usageLimitDisplayPercent(remaining, showUsed);
              const reset = formatResetsIn(window, now, m);
              return (
                <div key={window.id} className="grid min-w-0 gap-1.5">
                  <div className="flex flex-wrap items-baseline gap-x-2 text-muted-foreground">
                    <span className="font-medium">{window.label}</span>
                    <span className="text-sm font-semibold text-foreground">
                      {showUsed ? gt`${{ used: value }}% used` : gt`${{ remaining }}% left`}
                    </span>
                    {reset && <span className="ms-auto text-end">{reset}</span>}
                  </div>
                  <QuotaMeter value={value} fill="var(--contrast-foreground)" />
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </QuotaSection>
  );
}

function LimitValue({
  cell,
  label,
  used,
  now,
  color,
  zeroCap,
}: {
  readonly cell: LedgerCell | null;
  readonly label: string;
  readonly used: boolean;
  readonly now: number;
  readonly color: string;
  readonly zeroCap: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const heading = (
    <span className="min-w-11 font-medium text-muted-foreground @2xl/ledger:hidden">{label}</span>
  );
  if (!cell) {
    return (
      <div
        role="cell"
        className="flex min-h-5 flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
      >
        {heading}
        {zeroCap ? gt`$0 cap` : gt`Not reported`}
      </div>
    );
  }
  const { window, remaining, low, overPace, stale, locked, timeLeft } = cell;
  const value = usageLimitDisplayPercent(remaining, used);
  const tick = overPace && timeLeft != null ? usageLimitDisplayPercent(timeLeft, used) : null;
  const muted = stale || locked;
  const warning = muted ? null : low ? gt`Low` : overPace ? gt`Over pace` : null;
  const fill = muted ? "var(--muted-foreground)" : warning ? "var(--warning-foreground)" : color;
  const [timing, refill] = muted
    ? ledgerCellTimes(cell, (at) => ledgerCountdown(at, now, m), m)
    : [
        formatResetsIn(window, now, m) ??
          (window.usedPercent === 0 || window.id === "monthly_spend"
            ? null
            : gt`Reset time unknown`),
      ];
  return (
    <div role="cell" className="@container/value grid min-w-0 gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 @min-[14rem]/value:gap-x-2">
        {heading}
        <span
          className={cn(
            "inline-flex items-center gap-1 font-semibold @min-[12rem]/value:text-sm",
            remaining === 0 && "text-destructive",
            low && "text-warning-foreground",
            muted && "text-muted-foreground",
          )}
        >
          {locked && <LockIcon className="size-3" />}
          {ledgerBalance(cell, used, m)}
        </span>
        {warning && (
          <SharedTooltipTrigger
            render={<span className="inline-flex items-center gap-1 text-warning-foreground" />}
            label={warning}
          >
            {low ? <TriangleAlertIcon className="size-3" /> : <TrendingUpIcon className="size-3" />}
            <span className="sr-only @min-[19rem]/value:not-sr-only @2xl/ledger:@min-[16rem]/value:not-sr-only">
              {warning}
            </span>
          </SharedTooltipTrigger>
        )}
        {!locked && timing && (
          <span className="ms-auto text-end text-muted-foreground">{timing}</span>
        )}
      </div>
      <QuotaMeter
        value={locked && !used ? 0 : value}
        fill={fill}
        locked={locked ? remaining : 0}
        tick={tick}
      />
      {locked && (
        <div className="flex flex-wrap gap-x-3 text-muted-foreground">
          <span>{timing}</span>
          {refill && <span>{refill}</span>}
        </div>
      )}
      {cell.late && <span className="text-muted-foreground">{gt`Reset later than usual`}</span>}
    </div>
  );
}

function AccountName({
  row,
  name,
  showPlan,
  showMachine,
}: {
  readonly row: LedgerRow;
  readonly name: string;
  readonly showPlan: boolean;
  readonly showMachine: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const { account, status } = row;
  const readings = account.readings;
  return (
    <div
      role="rowheader"
      className="grid min-w-0 gap-1 text-xs text-muted-foreground [overflow-wrap:anywhere]"
    >
      <span className="text-sm font-medium text-foreground">{name}</span>
      {status !== "ready" && (
        <span
          className={cn(
            status === "blocked" && "text-destructive",
            status === "stale" && "text-info-foreground",
          )}
        >
          {ledgerStatus(row, m)}
        </span>
      )}
      {showPlan && account.plan && <span>{account.plan}</span>}
      {readings ? (
        <span>
          {gt`${{ count: readings.length }} machines`} ·{" "}
          {gt`Latest from ${{ machine: ledgerSourceLabel(readings[0]!.label) }}`}
        </span>
      ) : showMachine ? (
        <span>
          {ledgerSourceLabel(account.environments[0]?.label ?? account.sourceLabel ?? "")}
        </span>
      ) : null}
    </div>
  );
}

export function UsageLimitLedger({
  pool,
  now,
  showMachine,
}: {
  readonly pool: LimitPool;
  readonly now: number;
  readonly showMachine: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const used = useClientSettings((s) => s.usageLimitsShowUsed);
  const { rows, fields, names } = ledgerTable(pool, now, m);
  const label =
    pool.driver === "claudeAgent"
      ? "Claude Code"
      : (providerClients.get(pool.driver)?.label ?? String(pool.driver));
  const color =
    pool.driver === "codex"
      ? "light-dark(#3976bf,#8bbafa)"
      : pool.driver === "claudeAgent"
        ? "light-dark(#c45a37,#fa9079)"
        : barColor(pool.driver);
  const showPlan = rows.some(({ account }) => account.plan !== rows[0]?.account.plan);
  const ready = rows.filter((row) => row.ready).length;
  const source = rows[0]?.account.sourceLabel;
  const commonSource =
    source && rows.every(({ account }) => account.sourceLabel === source) ? source : null;
  const credits = rows.some(({ account }) => account.limits.resetCredits?.availableCount);
  const count = fields.length + Number(credits);
  return (
    <QuotaSection
      columns={count}
      tableLabel={label}
      footer={fields.map(({ description, window }) =>
        description ? (
          <p
            key={`${window.kind}:${window.id}`}
            className="px-4 pb-3 text-xs text-muted-foreground"
          >
            {description}
          </p>
        ) : null,
      )}
    >
      <div role="row" className={quotaHeader}>
        <div
          role="columnheader"
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 @2xl/ledger:grid @2xl/ledger:justify-normal"
        >
          <h2 className="flex min-w-0 items-start gap-2 text-sm font-semibold text-foreground">
            <ProviderInstanceIcon
              driverKind={pool.driver}
              displayName={label}
              indicatorBackground="var(--muted)"
              className="size-5 shrink-0"
              iconClassName="size-5"
            />
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span>{label}</span>
              {commonSource && (
                <span className="text-xs font-normal text-muted-foreground">
                  {ledgerSourceLabel(commonSource)}
                </span>
              )}
            </span>
          </h2>
          <span className="font-normal @2xl/ledger:ps-7">{gt`${{ ready }} of ${{ total: rows.length }} ready now`}</span>
        </div>
        {fields.map(({ window, label }) => (
          <div
            key={`${window.kind}:${window.id}`}
            role="columnheader"
            className="hidden [overflow-wrap:anywhere] @2xl/ledger:block"
          >
            {label}
          </div>
        ))}
        {credits && (
          <div role="columnheader" className="hidden @2xl/ledger:block">{gt`Reset credits`}</div>
        )}
      </div>
      {rows.map((row) => {
        const { account } = row;
        const name = names.get(account.key)!;
        const banked = account.limits.resetCredits;
        return (
          <div key={account.key} role="row" className={quotaRow}>
            <AccountName
              row={row}
              name={name}
              showPlan={showPlan}
              showMachine={!commonSource && (showMachine || !!account.sourceLabel)}
            />
            {fields.map(({ window, label, index }) => (
              <LimitValue
                key={`${window.kind}:${window.id}`}
                cell={row.cells[index] ?? null}
                label={label}
                used={used}
                now={now}
                color={normalizeProviderAccentColor(account.accentColor) ?? color}
                zeroCap={window.kind === "monthly" && Boolean(account.limits.zeroSpendCap)}
              />
            ))}
            {credits && (
              <div
                role="cell"
                className="min-w-0 text-muted-foreground empty:hidden @2xl/ledger:empty:block"
              >
                {banked?.availableCount && account.redeem ? (
                  <>
                    <span className="@2xl/ledger:hidden">{gt`Reset credits`}</span>
                    <ResetCredits
                      key={JSON.stringify(account.redeem)}
                      ledgerLabel={`${name} · ${ledgerSourceLabel(account.redeem.label)}`}
                      environmentId={account.redeem.environmentId}
                      input={account.redeem.input}
                      credits={banked}
                      now={now}
                    />
                  </>
                ) : banked?.availableCount ? (
                  <span>
                    {gt`Reset credits`} · {banked.availableCount}
                  </span>
                ) : null}
              </div>
            )}
          </div>
        );
      })}
    </QuotaSection>
  );
}
