import { ThreadDetailsPresence } from "./ThreadDetailsMotion";
import { T, useGT } from "gt-react";
import { CircleGaugeIcon, DollarSignIcon } from "@supaterm/icons";
import type { ComponentProps, ReactNode } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import {
  type ContextWindowSnapshot,
  formatContextWindowPercentage,
  formatContextWindowTokens,
} from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import { formatContextWindowCost, isContextWindowNearFull } from "./ContextWindow.logic";
import { ThreadDetailsMeter } from "./ThreadDetailsMeter";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { ContextWindowDetails } from "./ContextWindowDetails";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
  THREAD_DETAILS_PANEL_ROW_CLASS,
} from "./threadDetailsPanelStyles";

function useContextWindowLabel(usage: ContextWindowSnapshot | undefined) {
  const gt = useGT();
  const locale = useFormattingLocale();
  if (!usage) return undefined;
  const maxTokens = usage.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const used =
    maxTokens !== null && usage.usedPercentage !== null
      ? Math.round(Math.max(0, Math.min(100, usage.usedPercentage)))
      : null;
  const threshold = usage.autoCompactThreshold ?? null;
  const { inputTokens = null, cachedInputTokens = null, outputTokens = null } = usage;
  const usedTokens = formatContextWindowTokens(usage.usedTokens, locale);
  return [
    used !== null ? gt`Context: ${{ used }}% used` : gt`Context: ${{ usedTokens }} tokens used`,
    maxTokens !== null
      ? gt`${{ used: usedTokens }} of ${{ max: formatContextWindowTokens(maxTokens, locale) }} tokens`
      : null,
    inputTokens !== null
      ? gt`Input: ${{ tokens: formatContextWindowTokens(inputTokens, locale) }}`
      : null,
    inputTokens !== null && cachedInputTokens !== null && cachedInputTokens > 0
      ? gt({
          context: "input tokens read from the cache",
        })`Cached: ${{ tokens: formatContextWindowTokens(cachedInputTokens, locale) }}`
      : null,
    outputTokens !== null
      ? gt`Output: ${{ tokens: formatContextWindowTokens(outputTokens, locale) }}`
      : null,
    threshold !== null && threshold > 0
      ? gt({
          context: "token count at which the context is compacted automatically",
        })`Compacts at ${{ tokens: formatContextWindowTokens(threshold, locale) }}`
      : null,
  ]
    .filter((detail) => detail !== null)
    .join(". ");
}

export function ThreadDetailsUsage({
  contextWindow,
  children,
}: {
  contextWindow: ComponentProps<typeof ContextWindowDetails> | null;
  children?: ReactNode;
}) {
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const usage = contextWindow?.usage;
  const contextLabel = useContextWindowLabel(usage);
  if (!usage && !children) return <ThreadDetailsPresence />;

  const percentage = formatContextWindowPercentage(usage?.usedPercentage ?? null);
  const usedPercentage = Math.max(0, Math.min(100, usage?.usedPercentage ?? 0));
  const nearFull = isContextWindowNearFull(usedPercentage);
  const cost = usage?.cost ? formatContextWindowCost(usage.cost) : null;

  const section = (
    <ThreadDetailsSection
      headingId="thread-details-usage-heading"
      title={gt({ context: "thread details section heading" })`Usage`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <ThreadDetailsPresence>
        {contextWindow && usage ? (
          <>
            <dl className="m-0">
              <Popover>
                <PopoverTrigger
                  aria-label={contextLabel}
                  nativeButton={false}
                  openOnHover
                  delay={150}
                  closeDelay={contextWindow.onCompact ? 150 : 0}
                  render={
                    <div
                      className={cn(
                        THREAD_DETAILS_PANEL_ROW_CLASS,
                        "flex items-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-muted-foreground/50",
                      )}
                    >
                      <CircleGaugeIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                      <dt className="min-w-0 flex-1 truncate">
                        <T>Context used</T>
                      </dt>
                      <dd
                        className={cn(
                          "m-0 flex shrink-0 items-center gap-2 font-normal text-muted-foreground tabular-nums",
                          nearFull && "text-error",
                        )}
                      >
                        {percentage !== null ? (
                          <ThreadDetailsMeter
                            percent={usedPercentage}
                            tone={nearFull ? "error" : null}
                          />
                        ) : null}
                        <span className="min-w-10 text-right pointer-coarse:min-w-11">
                          {percentage ??
                            gt`${{ used: formatContextWindowTokens(usage.usedTokens, formattingLocale) }} tokens`}
                        </span>
                      </dd>
                    </div>
                  }
                />
                <PopoverPopup
                  tooltipStyle
                  side="left"
                  align="start"
                  padding="none"
                  width="sm"
                  className="text-left whitespace-normal"
                >
                  <ContextWindowDetails {...contextWindow} />
                </PopoverPopup>
              </Popover>
            </dl>
            <ThreadDetailsPresence>
              {cost !== null ? (
                <dl className={cn(THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS, "m-0 flex items-center")}>
                  <DollarSignIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                  <dt className="min-w-0 flex-1 truncate">
                    <T>Estimated cost</T>
                  </dt>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <dd
                          tabIndex={0}
                          className="m-0 flex h-6 min-w-10 max-w-1/2 shrink-0 items-center justify-end rounded-sm font-normal text-muted-foreground tabular-nums focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-muted-foreground/50 pointer-coarse:h-11 pointer-coarse:min-w-11"
                        />
                      }
                    >
                      <span className="truncate">{cost}</span>
                    </TooltipTrigger>
                    <TooltipPopup side="left" describesTrigger={false}>
                      {cost}
                    </TooltipPopup>
                  </Tooltip>
                </dl>
              ) : null}
            </ThreadDetailsPresence>
          </>
        ) : null}
      </ThreadDetailsPresence>
      <ThreadDetailsPresence>{children}</ThreadDetailsPresence>
    </ThreadDetailsSection>
  );
  return <ThreadDetailsPresence>{section}</ThreadDetailsPresence>;
}
