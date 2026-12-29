import type * as React from "react";
import { EyeIcon } from "@supaterm/icons";
import { useState } from "react";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type {
  PullRequestCheck,
  PullRequestChecksState,
  PullRequestRef,
} from "@supaterm/contracts/pullRequest";
import { withOccurrenceKeys } from "@supaterm/shared/occurrenceKeys";

import { useOpenLink } from "~/browser/useOpenLink";
import { cn } from "~/lib/utils";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useEnvironmentQuery } from "~/state/query";

import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { toastManager } from "../ui/toast";
import { groupPullRequestChecks } from "./pullRequestDetail.logic";
import {
  PullRequestCheckStatusIcon,
  PullRequestChecksRing,
  pullRequestCheckStatusLabel,
  pullRequestChecksStatePresentation,
  summarizePullRequestChecks,
} from "./pullRequestPresentation";
import { T, useGT, msg, useMessages } from "gt-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

// Fetch only on open to avoid per-row requests.
function LazyChecksBody({
  environmentId,
  reference,
  threadRef,
}: {
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  threadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const detailQuery = useEnvironmentQuery(
    pullRequestEnvironment.detail({ environmentId, input: reference }),
  );
  if (detailQuery.error !== null) {
    return <p className="text-muted-foreground text-xs">{detailQuery.error}</p>;
  }
  if (detailQuery.data === null) {
    return (
      <p className="text-muted-foreground text-xs">
        {detailQuery.isPending ? gt`Loading checks…` : gt`No checks reported`}
      </p>
    );
  }
  return <ChecksBody checks={detailQuery.data.checks} threadRef={threadRef} />;
}

function ChecksBody({
  checks,
  threadRef,
  showDetails = false,
}: {
  showDetails?: boolean;
  checks: ReadonlyArray<PullRequestCheck>;
  threadRef: ScopedThreadRef | null;
}) {
  const messages = useMessages();
  const openLink = useOpenLink(threadRef);
  const { attention, running, completed } = groupPullRequestChecks(checks);
  const rows = withOccurrenceKeys([...attention, ...running, ...completed], (check) => check.name);
  if (checks.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">
        <T>No checks reported</T>
      </p>
    );
  }
  return (
    <ScrollArea className="max-h-60">
      <ul className="flex flex-col">
        {/* Keyed by name and occurrence: the host is the one that decides how many runs
          share a name, and a repeated key is a rendering fault rather than a wrong list. */}
        {rows.map(({ item: check, key }, index) => {
          const detail =
            showDetails && index < attention.length + running.length ? check.description : null;
          const rowClassName = cn(
            "flex min-h-5 w-full min-w-0 items-center gap-2 rounded-sm py-0.5 text-left text-xs leading-4 pointer-coarse:min-h-11",
            check.url !== null &&
              "cursor-pointer transition-[background-color,scale] duration-150 ease-out hover:bg-accent/60 active:scale-[0.96] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
          );
          return (
            <li key={key}>
              <SharedTooltipTrigger
                render={
                  check.url === null ? (
                    <span className={rowClassName} />
                  ) : (
                    <button
                      type="button"
                      className={rowClassName}
                      onClick={(event) => {
                        if (!check.url) return;
                        void openLink(check.url, { event }).catch((error: unknown) => {
                          console.error(error);
                          toastManager.add({
                            type: "error",
                            title: messages(msg("Unable to open check details")),
                          });
                        });
                      }}
                    />
                  )
                }
                label={
                  <div className="flex flex-col gap-1">
                    <span>{check.name}</span>
                    <span className="text-muted-foreground">
                      {pullRequestCheckStatusLabel(check, messages)}
                    </span>
                    {check.description ? <span>{check.description}</span> : null}
                  </div>
                }
              >
                <PullRequestCheckStatusIcon status={check.status} />
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="block truncate">
                    {check.name}
                  </span>
                  {detail ? (
                    <span dir="auto" className="line-clamp-2 wrap-anywhere text-muted-foreground">
                      {detail}
                    </span>
                  ) : null}
                </span>
                <span className="sr-only">: {pullRequestCheckStatusLabel(check, messages)}</span>
              </SharedTooltipTrigger>
            </li>
          );
        })}
      </ul>
    </ScrollArea>
  );
}

export function PullRequestChecksPopover({
  checksState,
  watch,
  checks,
  stale = false,
  environmentId,
  reference,
  threadRef = null,
  variant = "icon",
  align = "start",
  className,
  render,
  children,
}: {
  checksState: PullRequestChecksState | null;
  watch?: { label: string; detail?: string };
  checks?: ReadonlyArray<PullRequestCheck> | undefined;
  stale?: boolean;
  environmentId?: EnvironmentId;
  reference?: PullRequestRef;
  threadRef?: ScopedThreadRef | null;
  align?: "start" | "end";
  variant?: "icon" | "button";
  className?: string;
  render?: React.ReactElement;
  children?: React.ReactNode;
}) {
  const messages = useMessages();
  const gt = useGT();
  const [side, setSide] = useState<"top" | "bottom">("bottom");
  const presentation =
    checksState === null
      ? { label: watch?.label ?? gt`Checks`, Icon: EyeIcon, toneClassName: "text-muted-foreground" }
      : pullRequestChecksStatePresentation(checksState, messages);
  const summary = !checks?.length || stale ? null : summarizePullRequestChecks(checks, messages);
  const triggerLabel =
    variant === "button"
      ? gt`Open checks: ${{ summary: summary ?? presentation.label }}`
      : gt`Checks: ${{ summary: presentation.label }}`;
  return (
    <Popover
      onOpenChange={(open, details) => {
        if (!open || !details.trigger) return;
        // The initial loading row can fit below the trigger even when the expanded checks cannot.
        const view = details.trigger.ownerDocument.defaultView;
        if (!view) return;
        const bounds = details.trigger.getBoundingClientRect();
        setSide(bounds.top > view.innerHeight - bounds.bottom ? "top" : "bottom");
      }}
    >
      <PopoverTrigger
        nativeButton={variant === "button"}
        openOnHover
        delay={150}
        closeDelay={150}
        aria-description={children ? triggerLabel : undefined}
        aria-label={children ? undefined : triggerLabel}
        render={
          variant === "button" ? (
            (render ?? <Button variant="ghost" size="sm" className={className} />)
          ) : (
            <span
              role="button"
              tabIndex={0}
              className={cn("inline-flex shrink-0 cursor-pointer items-center", className)}
            />
          )
        }
        onClick={(event) => event.stopPropagation()}
      >
        {checks !== undefined && checks.length > 0 && !stale ? (
          <PullRequestChecksRing checks={checks} />
        ) : (
          <presentation.Icon aria-hidden className={cn("size-3.5", presentation.toneClassName)} />
        )}
        {children}
      </PopoverTrigger>
      <PopoverPopup
        align={align}
        width="md"
        side={side}
        collisionAvoidance={{ align: "shift", fallbackAxisSide: "none" }}
        onClick={(event) => event.stopPropagation()}
      >
        <p className="mb-1 font-medium text-sm">{presentation.label}</p>
        {summary === null ? null : (
          <p className="mb-2 text-muted-foreground text-xs tabular-nums">{summary}</p>
        )}
        {stale ? (
          <p className="text-muted-foreground text-xs">
            <T>Check details are out of date. Refresh the pull request to update them.</T>
          </p>
        ) : checks !== undefined ? (
          <ChecksBody checks={checks} threadRef={threadRef} showDetails={watch !== undefined} />
        ) : environmentId !== undefined && reference !== undefined ? (
          <LazyChecksBody
            environmentId={environmentId}
            reference={reference}
            threadRef={threadRef}
          />
        ) : null}
        {watch?.detail ? (
          <p className="mt-2 border-t border-border pt-2 text-xs text-muted-foreground">
            {watch.detail}
          </p>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}
