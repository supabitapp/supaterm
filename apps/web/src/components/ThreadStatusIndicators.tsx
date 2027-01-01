import { useAtomMount } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { contextMenuSourceOf } from "../contextMenuSource";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";

import { pullRequestDetailToVcsStatus } from "@supaterm/client-runtime/state/pull-requests";
import {
  findNamedThreadPullRequest,
  foldSearchQuery,
  referencesNameLink,
} from "@supaterm/shared/paletteSearch";
import {
  threadSearchPullRequests,
  visibleThreadPullRequests,
} from "@supaterm/shared/threadPullRequests";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { VcsStatusResult } from "@supaterm/contracts/git";
import type { ThreadIssueLink } from "@supaterm/contracts/issue";
import type { PullRequestSummary } from "@supaterm/contracts/pullRequest";
import type {
  ThreadLinkedPullRequest,
  ThreadPullRequestLink,
} from "@supaterm/contracts/threadPullRequest";
import { FolderGitIcon, TerminalIcon } from "@supaterm/icons";
import { useStableCallback } from "~/hooks/useStableCallback";
import { readRightPanelSheetShown } from "~/hooks/useRightPanelSheetLayout";
import {
  useEnvironmentLabel,
  useEnvironmentMachineKind,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";
import { useProject } from "../state/entities";
import {
  isThreadPullRequestDismissed,
  openFirstPullRequestListLines,
  type PullRequestListLine,
  resolveThreadCurrentPullRequestLink,
  type ThreadPullRequestBadge,
  threadPullRequestCountLabel,
} from "@supaterm/client-runtime/thread-pull-requests";
import { useRender } from "@base-ui/react/use-render";
import {
  type ComponentType,
  type ReactNode,
  type AnimationEvent,
  type MouseEvent,
  type ReactElement,
} from "react";
import { cn } from "../lib/utils";
import { textDirection } from "../textDirection";
import {
  preloadPullRequestDetailPanel,
  preloadThreadPullRequestsPanel,
} from "./chat/rightPanelSurfacePreload";
import { Button } from "./ui/button";
import { revealThreadTerminal } from "../lib/revealThreadTerminal";
import { preloadThreadTerminalDrawer } from "./PersistentThreadTerminals";

import { useEnvironmentQuery } from "../state/query";
import {
  linkedPullRequestDetailAtom,
  useLinkedThreadPullRequestSummary,
  useSharedPullRequestSummary,
  useSharedThreadPullRequestBadge,
} from "../state/pullRequests";
import { useThreadRunningTerminalIds } from "../state/terminalSessions";
import { useBranchPullRequestLinkedElsewhere } from "../state/threads";
import { vcsEnvironment } from "../state/vcs";
import {
  sourceControlClients,
  UNKNOWN_SOURCE_CONTROL_CLIENT,
} from "@supaterm/client-runtime/source-control-clients";
import {
  pullRequestMatchesSearchQuery,
  resolveThreadStatusPill,
  type ThreadStatusPill,
  useRetainedValue,
  useSidebarRowSubscriptionLease,
} from "./Sidebar.logic";

import type { SidebarThreadSummary } from "../types";
import { formatWorktreePathForDisplay } from "../worktreeCleanup";
import { resolveThreadStatusPresentation, ThreadStatusIcon } from "./sidebar/ThreadTopStatus";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import {
  PULL_REQUEST_STATE_PRESENTATION,
  PullRequestGlyph,
  type PullRequestGlyphIcon,
} from "./pullRequest/pullRequestIcons";
import { showPullRequestLinkContextMenu } from "./pullRequest/pullRequestLinkContextMenu";
import { resolvePullRequestState } from "./pullRequest/pullRequestPresentation";
import { useGT, msg, useMessages, plural, select, part, T, Var, mSource } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";
import { changeRequestTermKind, type ChangeRequestTermKind } from "./pullRequest/changeRequestTerm";
import { ThreadDetailsIssueRows } from "./chat/ThreadDetailsIssueRows";
import { IssueGlyph, issueStatePresentation } from "./issue/issuePresentation";
import { useSidebarLinkedIssueState } from "../state/issues";

export interface PrStatusIndicator {
  label: string;
  colorClass: string;
  Icon: PullRequestGlyphIcon;
  tooltip: string;
  tooltipLead: string;
  tooltipTitle: string;
  url: string;
}

export interface TerminalStatusIndicator {
  label: string;
  colorClass: string;
  pulse: boolean;
}

export type ThreadPr = VcsStatusResult["pr"];

export interface LinkedThreadPullRequestStatus {
  readonly pr: NonNullable<ThreadPr>;
  readonly sourceControlProvider: NonNullable<VcsStatusResult["sourceControlProvider"]>;
}

const NO_QUERY_ATOM = Atom.make(null);

export function useLinkedThreadPullRequest(
  environmentId: EnvironmentId | null,
  pullRequests: ReadonlyArray<ThreadPullRequestLink> | undefined,
  branchPullRequest?: ThreadLinkedPullRequest | null,
  enabled = true,
  projectId?: ProjectId,
): LinkedThreadPullRequestStatus | null {
  const current = resolveThreadCurrentPullRequestLink(pullRequests ?? []);
  const currentStatus = useLinkedPullRequestStatus(environmentId, projectId ?? null, current);
  const fallback = current === null ? branchPullRequest : null;
  // The query atom and shared summary effect key on this object, and a sidebar row
  // must not touch the summary cache on every render.
  const reference = fallback == null ? null : linkedPullRequestReference(fallback);
  // Mounted for its answers, which land in the shared summary read below.
  useAtomMount(
    !enabled || environmentId === null || reference === null
      ? NO_QUERY_ATOM
      : linkedPullRequestDetailAtom({ environmentId, input: reference }),
  );
  const detail = useSharedPullRequestSummary(environmentId, reference);
  return currentStatus ?? (detail === null ? null : summaryStatus(detail));
}

function summaryStatus(detail: PullRequestSummary): LinkedThreadPullRequestStatus {
  return {
    pr: pullRequestDetailToVcsStatus(detail),
    sourceControlProvider: {
      kind: detail.provider,
      name: sourceControlClients.get(detail.provider).label,
      baseUrl: "",
    },
  };
}

export function useLinkedPullRequestStatus(
  environmentId: EnvironmentId | null,
  projectId: ProjectId | null,
  link: ThreadPullRequestLink | null,
): LinkedThreadPullRequestStatus | null {
  const summary = useLinkedThreadPullRequestSummary(environmentId, projectId, link);
  return summary === null
    ? link === null
      ? null
      : linkedPullRequestSnapshotStatus(link)
    : summaryStatus(summary);
}

/** The pull request a thread shows: its current link, else the one found for its branch. */
export function useThreadDisplayedPullRequest(
  environmentId: EnvironmentId,
  thread: Pick<EnvironmentThreadShell, "projectId" | "pullRequests" | "branchPullRequest"> | null,
  branchPr: ThreadPr = null,
  branchSourceControlProvider?: VcsStatusResult["sourceControlProvider"],
) {
  const m = useMessages();
  const linkedStatus = useLinkedThreadPullRequest(
    environmentId,
    thread?.pullRequests,
    thread?.branchPullRequest,
    true,
    thread?.projectId,
  );
  const currentLink = resolveThreadCurrentPullRequestLink(thread?.pullRequests ?? []);
  const pr = linkedStatus?.pr ?? (currentLink === null ? branchPr : null);
  const badge = useSharedThreadPullRequestBadge(
    environmentId,
    thread?.projectId,
    thread?.pullRequests,
  );
  return {
    currentLink,
    badge,
    pr,
    status: prStatusIndicator(
      pr,
      linkedStatus?.sourceControlProvider ?? branchSourceControlProvider,
      m,
    ),
    number: currentLink?.number ?? pr?.number,
    url: currentLink?.url ?? pr?.url,
  };
}

function linkedPullRequestReference(fallback: ThreadLinkedPullRequest) {
  const host = sourceControlClients.parseChangeRequestUrl(fallback.url)?.link.host;
  return { ...fallback, ...(host === undefined ? {} : { host }) };
}

function changeRequestTerminologyForUrl(url: string | undefined) {
  const host = url === undefined ? null : sourceControlClients.findByChangeRequestUrl(url);
  return (host ?? sourceControlClients.get(undefined)).changeRequest;
}

function linkedPullRequestSnapshotStatus(
  link: ThreadPullRequestLink,
): LinkedThreadPullRequestStatus | null {
  const snapshot = link.snapshot;
  if (snapshot === null) return null;
  const kind = (
    sourceControlClients.findByChangeRequestUrl(link.url) ?? sourceControlClients.get(undefined)
  ).kind;
  return {
    pr: {
      number: link.number,
      url: link.url,
      title: snapshot.title,
      state: snapshot.state,
      isDraft: snapshot.isDraft,
      headRef: snapshot.headBranch,
      baseRef: snapshot.baseBranch,
      ...(snapshot.updatedAt === null ? {} : { updatedAt: snapshot.updatedAt }),
    },
    sourceControlProvider: { kind, name: kind, baseUrl: "" },
  };
}

export {
  resolveThreadPullRequestBadge,
  type ThreadPullRequestBadge,
} from "@supaterm/client-runtime/thread-pull-requests";

export interface ThreadPullRequestBadgePresentation {
  readonly Icon: PullRequestGlyphIcon;
  readonly toneClassName: string;
  readonly label: string;
  readonly text: string | number;
  /** Links folded into the badge beyond the one it names: stack layers or unrelated links. */
  readonly more: number;
}

type PullRequestBadgeState = NonNullable<ThreadPullRequestBadge["state"]>;

function stackBadgeLabel(
  state: PullRequestBadgeState,
  count: number,
  term: ChangeRequestTermKind,
  resolve: MessageResolver,
): string {
  switch (state) {
    case "open":
      return resolve(
        msg`${plural(
          { count },
          {
            one: part`Stack of ${{ count }} ${select(
              { term },
              {
                mr: "merge requests",
                cr: "change requests",
                other: "pull requests",
              },
            )}, open`,
            other: part`Stack of ${{ count }} ${select(
              { term },
              {
                mr: "merge requests",
                cr: "change requests",
                other: "pull requests",
              },
            )}, open`,
          },
        )}`,
      );
    case "draft":
      return resolve(
        msg`${plural(
          { count },
          {
            one: part`Stack of ${{ count }} ${select(
              { term },
              {
                mr: "merge requests",
                cr: "change requests",
                other: "pull requests",
              },
            )}, draft`,
            other: part`Stack of ${{ count }} ${select(
              { term },
              {
                mr: "merge requests",
                cr: "change requests",
                other: "pull requests",
              },
            )}, draft`,
          },
        )}`,
      );
    case "closed":
      return resolve(
        msg`${plural(
          { count },
          {
            one: part`Stack of ${{ count }} ${select(
              { term },
              {
                mr: "merge requests",
                cr: "change requests",
                other: "pull requests",
              },
            )}, closed`,
            other: part`Stack of ${{ count }} ${select(
              { term },
              {
                mr: "merge requests",
                cr: "change requests",
                other: "pull requests",
              },
            )}, closed`,
          },
        )}`,
      );
    case "merged":
      return resolve(
        msg`${plural(
          { count },
          {
            one: part`Stack of ${{ count }} ${select(
              { term },
              {
                mr: "merge requests",
                cr: "change requests",
                other: "pull requests",
              },
            )}, merged`,
            other: part`Stack of ${{ count }} ${select(
              { term },
              {
                mr: "merge requests",
                cr: "change requests",
                other: "pull requests",
              },
            )}, merged`,
          },
        )}`,
      );
  }
}

function moreLinkedBadgeLabel(
  state: PullRequestBadgeState,
  tooltip: string,
  others: number,
  resolve: MessageResolver,
): string {
  switch (state) {
    case "open":
      return resolve(
        msg`${plural(
          { others },
          {
            one: part`${{ tooltip }}, and ${{ others }} more linked; overall open`,
            other: part`${{ tooltip }}, and ${{ others }} more linked; overall open`,
          },
        )}`,
      );
    case "draft":
      return resolve(
        msg`${plural(
          { others },
          {
            one: part`${{ tooltip }}, and ${{ others }} more linked; overall draft`,
            other: part`${{ tooltip }}, and ${{ others }} more linked; overall draft`,
          },
        )}`,
      );
    case "closed":
      return resolve(
        msg`${plural(
          { others },
          {
            one: part`${{ tooltip }}, and ${{ others }} more linked; overall closed`,
            other: part`${{ tooltip }}, and ${{ others }} more linked; overall closed`,
          },
        )}`,
      );
    case "merged":
      return resolve(
        msg`${plural(
          { others },
          {
            one: part`${{ tooltip }}, and ${{ others }} more linked; overall merged`,
            other: part`${{ tooltip }}, and ${{ others }} more linked; overall merged`,
          },
        )}`,
      );
  }
}

function prStatusLabels(
  state: PullRequestBadgeState,
  term: ChangeRequestTermKind,
  number: number,
  resolve: MessageResolver,
): { readonly label: string; readonly tooltipLead: string } {
  switch (state) {
    case "open":
      return {
        label: resolve(
          msg`${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} open`,
        ),
        tooltipLead: resolve(
          msg`${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} #${{ number }} - Open`,
        ),
      };
    case "draft":
      return {
        label: resolve(
          msg`${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} draft`,
        ),
        tooltipLead: resolve(
          msg`${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} #${{ number }} - Draft`,
        ),
      };
    case "closed":
      return {
        label: resolve(
          msg`${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} closed`,
        ),
        tooltipLead: resolve(
          msg`${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} #${{ number }} - Closed`,
        ),
      };
    case "merged":
      return {
        label: resolve(
          msg`${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} merged`,
        ),
        tooltipLead: resolve(
          msg`${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} #${{ number }} - Merged`,
        ),
      };
  }
}

function resolveThreadPullRequestBadgePresentation(
  {
    badge,
    number,
    url,
    status,
  }: {
    readonly badge: ThreadPullRequestBadge | null;
    readonly number?: number | undefined;
    readonly url?: string | undefined;
    readonly status: PrStatusIndicator | null;
  },
  resolve: MessageResolver = mSource,
): ThreadPullRequestBadgePresentation | null {
  const term = changeRequestTermKind(changeRequestTerminologyForUrl(url));
  const aggregate = badge?.state == null ? null : PULL_REQUEST_STATE_PRESENTATION[badge.state];
  if (badge?.kind === "stack") {
    return {
      Icon: PullRequestGlyph.stack,
      toneClassName: aggregate?.toneClassName ?? "text-muted-foreground",
      label:
        badge.state === null
          ? resolve(threadPullRequestCountLabel(badge, term))
          : stackBadgeLabel(badge.state, badge.layers, term, resolve),
      text: badge.layers,
      more: badge.layers - 1,
    };
  }
  if (number === undefined || url === undefined) return null;

  const tooltip =
    status?.tooltip ??
    resolve(
      msg`${select(
        { term },
        {
          mr: "MR",
          cr: "change request",
          other: "PR",
        },
      )} #${{ number }}, status pending`,
    );
  if (badge?.kind === "pull-request" && badge.others > 0) {
    return {
      Icon: aggregate?.Icon ?? PullRequestGlyph.pullRequest,
      toneClassName: aggregate?.toneClassName ?? "text-muted-foreground",
      label:
        badge.state === null
          ? resolve(threadPullRequestCountLabel(badge, term))
          : moreLinkedBadgeLabel(badge.state, tooltip, badge.others, resolve),
      text: `+${badge.others + 1}`,
      more: badge.others,
    };
  }
  return {
    Icon: status?.Icon ?? PullRequestGlyph.pullRequest,
    toneClassName: status?.colorClass ?? "text-muted-foreground",
    label: tooltip,
    text: number,
    more: 0,
  };
}

export function ThreadPullRequestBadgeControl({
  render,
  badge,
  environmentId,
  projectId,
  pullRequests,
  number,
  url,
  status,
  onOpenList,
  onOpenPullRequest,
  side,
}: {
  render: ReactElement<{ render?: useRender.RenderProp }>;
  badge: ThreadPullRequestBadge | null;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  pullRequests: ReadonlyArray<ThreadPullRequestLink>;
  number?: number | undefined;
  url?: string | undefined;
  status: PrStatusIndicator | null;
  onOpenList: () => void;
  onOpenPullRequest: (event: MouseEvent<HTMLElement>, url?: string) => void;
  side?: ThreadLinkBadgeSide | undefined;
}) {
  const messages = useMessages();
  const presentation = resolveThreadPullRequestBadgePresentation(
    { badge, number, url, status },
    messages,
  );
  if (presentation === null) return null;
  return (
    <PullRequestBadge
      render={render}
      presentation={presentation}
      opensList={badge !== null && (badge.kind === "stack" || badge.others > 0)}
      url={url}
      number={number}
      status={status}
      environmentId={environmentId}
      projectId={projectId}
      pullRequests={pullRequests}
      onOpenList={onOpenList}
      onOpenPullRequest={onOpenPullRequest}
      side={side}
    />
  );
}

// The badge sits inside rows with their own menu, and React bubbles its popup's events there
// through the portal, so the right-click must stop here.
function showPullRequestContextMenuAt(
  event: MouseEvent<HTMLElement>,
  url: string,
  options?: Pick<Parameters<typeof showPullRequestLinkContextMenu>[0], "number" | "onShowLinked">,
) {
  event.preventDefault();
  event.stopPropagation();
  void showPullRequestLinkContextMenu({
    origin: event.currentTarget,
    ...options,
    url,
    host: sourceControlClients.findByChangeRequestUrl(url) ?? UNKNOWN_SOURCE_CONTROL_CLIENT,
    position: { x: event.clientX, y: event.clientY },
    source: contextMenuSourceOf(event),
  });
}

function PullRequestBadge({
  render,
  presentation,
  opensList,
  url,
  number,
  status,
  environmentId,
  projectId,
  pullRequests,
  onOpenList,
  onOpenPullRequest,
  side,
}: {
  render: ReactElement<{ render?: useRender.RenderProp }>;
  presentation: NonNullable<ReturnType<typeof resolveThreadPullRequestBadgePresentation>>;
  opensList: boolean;
  url: string | undefined;
  number: number | undefined;
  status: PrStatusIndicator | null;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  pullRequests: ReadonlyArray<ThreadPullRequestLink>;
  onOpenList: () => void;
  onOpenPullRequest: (event: MouseEvent<HTMLElement>, url?: string) => void;
  side: ThreadLinkBadgeSide | undefined;
}) {
  const onClick = opensList
    ? (event: MouseEvent<HTMLElement>) => {
        event.preventDefault();
        event.stopPropagation();
        onOpenList();
      }
    : onOpenPullRequest;
  const hasLinkedPullRequests = pullRequests.some((link) => link.source !== "stack-dismissed");
  const onContextMenu =
    url === undefined
      ? undefined
      : (event: MouseEvent<HTMLElement>) =>
          showPullRequestContextMenuAt(event, url, {
            number: opensList ? number : undefined,
            onShowLinked: hasLinkedPullRequests ? onOpenList : undefined,
          });
  const element = opensList ? (
    <button type="button" />
  ) : (
    <a href={url} target="_blank" rel="noopener noreferrer" />
  );
  const preloadTarget = opensList ? preloadThreadPullRequestsPanel : preloadPullRequestDetailPanel;
  const control = useRender({
    render,
    props: {
      render: element,
      "aria-label": presentation.label,
      onPointerEnter: preloadTarget,
      onFocus: preloadTarget,
      onPointerDown: (event: MouseEvent<HTMLElement>) => event.stopPropagation(),
      onClick,
      onContextMenu,
    },
  });
  return (
    <ThreadLinkBadge
      key={opensList ? "list" : "link"}
      control={control}
      Icon={presentation.Icon}
      toneClassName={presentation.toneClassName}
      text={presentation.text}
      side={side}
    >
      {hasLinkedPullRequests ? (
        <ThreadPullRequestsMiniList
          environmentId={environmentId}
          projectId={projectId}
          pullRequests={pullRequests}
          onOpenPullRequest={onOpenPullRequest}
          onShowAll={onOpenList}
        />
      ) : number !== undefined && url !== undefined ? (
        <ul className="flex flex-col gap-1">
          <ThreadPullRequestMiniListItem
            number={number}
            url={url}
            title={status?.tooltipTitle ?? presentation.label}
            presentation={presentation}
            onOpenPullRequest={onOpenPullRequest}
          />
        </ul>
      ) : null}
    </ThreadLinkBadge>
  );
}

type ThreadLinkBadgeSide = "top" | "right";

function ThreadLinkBadge({
  control,
  Icon,
  toneClassName,
  text,
  capText = true,
  side = "top",
  children,
}: {
  control: ReactElement;
  Icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  toneClassName: string;
  text: string | number;
  /** Issue keys show in full; they are what tells neighbouring issues apart. */
  capText?: boolean | undefined;
  side?: ThreadLinkBadgeSide | undefined;
  children: ReactNode;
}) {
  return (
    // The shared popup renders at the app root, so a right-click in it never reaches the row.
    <SharedTooltipTrigger
      render={control}
      side={side}
      {...(side === "right" ? { align: "start" as const } : {})}
      sideOffset={0}
      holdPositionOnExit={side === "right"}
      variant="glass"
      className="w-80 max-w-[calc(100vw-2rem)] text-left whitespace-normal"
      label={
        <div className="-mx-1 max-h-[calc(var(--available-height)-0.5rem-2px)] overflow-y-auto overscroll-contain">
          {children}
        </div>
      }
    >
      <span className={cn("contents font-normal text-xs tabular-nums", toneClassName)}>
        <Icon aria-hidden className="size-3 shrink-0" />
        <span className={cn("truncate", capText && "max-w-16")}>{text}</span>
      </span>
    </SharedTooltipTrigger>
  );
}

// Hover previews stay short: rendering hundreds of rows froze the page and
// filled the screen. The full list lives in the Linked items tab.
const LINKED_ITEMS_PREVIEW_LIMIT = 8;

function LinkedItemsOverflow({
  hidden,
  onShowAll,
}: {
  hidden: number;
  onShowAll?: (() => void) | undefined;
}) {
  if (hidden <= 0) return null;
  if (!onShowAll) {
    return (
      <div className="px-1 pt-1 text-muted-foreground">
        <T>
          +<Var>{hidden}</Var> more
        </T>
      </div>
    );
  }
  return (
    <Button
      variant="ghost-muted"
      size="xs"
      className="mt-1 w-full justify-start"
      onPointerEnter={preloadThreadPullRequestsPanel}
      onFocus={preloadThreadPullRequestsPanel}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onShowAll();
      }}
    >
      <T>
        +<Var>{hidden}</Var> more in Linked items
      </T>
    </Button>
  );
}

export function ThreadLinkedIssueBadgeControl({
  render,
  environmentId,
  threadRef,
  issues,
  liveStatus = true,
  onOpenList,
  onActivate,
  side,
}: {
  render: ReactElement<{ render?: useRender.RenderProp }>;
  environmentId: EnvironmentId;
  threadRef: ScopedThreadRef;
  issues: ReadonlyArray<ThreadIssueLink>;
  /** When false, the badge renders from `issues` without the live state lookup. */
  liveStatus?: boolean | undefined;
  onOpenList: () => void;
  /** Runs after a row click already opened the issue panel; the sidebar activates its thread then. */
  onActivate?: (() => void) | undefined;
  side?: ThreadLinkBadgeSide | undefined;
}) {
  const gt = useGT();
  const firstIssue = issues[0];
  const issueCount = issues.length;
  const issueState = useSidebarLinkedIssueState(environmentId, liveStatus ? issues : undefined);
  const issueStatus = issueState === null ? null : issueStatePresentation(issueState);
  const issueLabel =
    issueCount === 1 && firstIssue
      ? issueStatus
        ? gt`Issue ${{ key: firstIssue.displayKey }}: ${{ title: firstIssue.title }}, ${{ state: issueStatus.label }}`
        : gt`Issue ${{ key: firstIssue.displayKey }}: ${{ title: firstIssue.title }}`
      : gt`${plural(
          { count: issueCount },
          {
            one: part`${{ count: issueCount }} linked issue`,
            other: part`${{ count: issueCount }} linked issues`,
          },
        )}`;
  const control = useRender({
    render,
    props: {
      "aria-label": issueLabel,
      onPointerEnter: preloadThreadPullRequestsPanel,
      onFocus: preloadThreadPullRequestsPanel,
      onPointerDown: (event: MouseEvent<HTMLElement>) => event.stopPropagation(),
      onClick: (event: MouseEvent<HTMLElement>) => {
        event.preventDefault();
        event.stopPropagation();
        onOpenList();
      },
    },
  });
  if (firstIssue === undefined) return null;
  return (
    <ThreadLinkBadge
      control={control}
      Icon={issueStatus?.Icon ?? IssueGlyph.issue}
      toneClassName={issueStatus?.toneClassName ?? "text-muted-foreground"}
      text={issueCount === 1 ? firstIssue.displayKey.replace(/^#/, "") : `+${issueCount}`}
      capText={false}
      side={side}
    >
      <ThreadDetailsIssueRows
        links={issues.slice(0, LINKED_ITEMS_PREVIEW_LIMIT)}
        threadRef={threadRef}
        compact={false}
        mountScope="sidebar-tooltip"
        {...(onActivate ? { onOpen: onActivate } : {})}
      />
      <LinkedItemsOverflow
        hidden={issueCount - LINKED_ITEMS_PREVIEW_LIMIT}
        onShowAll={onOpenList}
      />
    </ThreadLinkBadge>
  );
}

export function ThreadPullRequestsMiniList({
  environmentId,
  projectId,
  pullRequests,
  onOpenPullRequest,
  onShowAll,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  pullRequests: ReadonlyArray<ThreadPullRequestLink>;
  onOpenPullRequest?: (event: MouseEvent<HTMLAnchorElement>, url: string) => void;
  onShowAll?: (() => void) | undefined;
}) {
  const gt = useGT();
  const { shown, hiddenCount } = previewChains(openFirstPullRequestListLines(pullRequests));
  if (shown.length === 0) return null;
  // A thread can link stacks from more than one host, so each stack names its own.
  const stackTerm = (lines: ReadonlyArray<PullRequestListLine>) =>
    changeRequestTermKind(
      sourceControlClients.findByChangeRequestUrl(lines[0]!.link.url)?.changeRequest ??
        sourceControlClients.get(undefined).changeRequest,
    );
  // Interactive rows carry their own hover padding; the stack heading lines up with them.
  const inset = onOpenPullRequest ? "px-1" : undefined;
  const row = (line: PullRequestListLine) => (
    <LinkedPullRequestMiniListItem
      key={`${line.link.host}/${line.link.repository}#${line.link.number}`}
      environmentId={environmentId}
      projectId={projectId}
      line={line}
      onOpenPullRequest={onOpenPullRequest}
    />
  );
  return (
    <>
      <ul className={cn("flex flex-col", onOpenPullRequest ? "gap-1" : "gap-1.5")}>
        {shown.map((lines) =>
          lines.length < 2 ? (
            lines.map(row)
          ) : (
            <li
              key={lines[0]!.chainKey}
              className={cn(
                "rounded-md outline outline-border/60",
                onOpenPullRequest ? "py-0.5" : "-mx-1.5 px-1.5 py-1",
              )}
            >
              <div className={cn("flex min-w-0 items-center gap-2 text-muted-foreground", inset)}>
                <PullRequestGlyph.stack aria-hidden className="size-3 shrink-0" />
                <span className="shrink-0 text-foreground">
                  <T context="noun, a stack of pull requests">Stack</T>
                </span>
                <span className="min-w-0 truncate">
                  {gt`${plural(
                    { count: lines.length },
                    {
                      one: part`${{ count: lines.length }} ${select(
                        { term: stackTerm(lines) },
                        { mr: "merge request", cr: "change request", other: "pull request" },
                      )}`,
                      other: part`${{ count: lines.length }} ${select(
                        { term: stackTerm(lines) },
                        { mr: "merge requests", cr: "change requests", other: "pull requests" },
                      )}`,
                    },
                  )}`}
                </span>
              </div>
              <ul
                className={cn("flex flex-col", onOpenPullRequest ? "mt-1 gap-1" : "mt-1.5 gap-1.5")}
              >
                {lines.map(row)}
              </ul>
            </li>
          ),
        )}
      </ul>
      <LinkedItemsOverflow hidden={hiddenCount} onShowAll={onShowAll} />
    </>
  );
}

function previewChains(lines: ReadonlyArray<PullRequestListLine>) {
  const shown: Array<Array<PullRequestListLine>> = [];
  for (const line of lines.slice(0, LINKED_ITEMS_PREVIEW_LIMIT)) {
    const last = shown.at(-1);
    if (last !== undefined && last[0]!.chainKey === line.chainKey) last.push(line);
    else shown.push([line]);
  }
  return { shown, hiddenCount: lines.length - LINKED_ITEMS_PREVIEW_LIMIT };
}

function LinkedPullRequestMiniListItem({
  environmentId,
  projectId,
  line,
  onOpenPullRequest,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  line: PullRequestListLine;
  onOpenPullRequest: ((event: MouseEvent<HTMLAnchorElement>, url: string) => void) | undefined;
}) {
  const m = useMessages();
  const pr = useLinkedPullRequestStatus(environmentId, projectId, line.link)?.pr ?? null;
  return (
    <ThreadPullRequestMiniListItem
      number={line.link.number}
      url={line.link.url}
      title={pr?.title ?? line.link.repository}
      presentation={
        pr === null
          ? null
          : resolvePullRequestState({ state: pr.state, isDraft: pr.isDraft ?? false }, m)
      }
      onOpenPullRequest={onOpenPullRequest}
    />
  );
}

function ThreadPullRequestMiniListItem({
  number,
  url,
  title,
  presentation,
  onOpenPullRequest,
}: {
  number: number;
  url: string;
  title: string;
  presentation: Pick<ThreadPullRequestBadgePresentation, "Icon" | "toneClassName"> | null;
  onOpenPullRequest?: ((event: MouseEvent<HTMLAnchorElement>, url: string) => void) | undefined;
}) {
  const Icon = presentation?.Icon ?? PullRequestGlyph.pullRequest;
  const content = (
    <>
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-3 shrink-0",
          presentation?.toneClassName ?? "text-muted-foreground",
        )}
      />
      <span className="shrink-0 font-mono tabular-nums">#{number}</span>
      <span
        dir={textDirection(title)}
        className="line-clamp-2 min-w-0 text-foreground/75 wrap-anywhere"
      >
        {title}
      </span>
    </>
  );
  return (
    <li>
      {onOpenPullRequest ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-w-0 items-start gap-2 rounded-sm px-1 py-1 hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          onPointerEnter={preloadPullRequestDetailPanel}
          onFocus={preloadPullRequestDetailPanel}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => onOpenPullRequest(event, url)}
          onContextMenu={(event) => showPullRequestContextMenuAt(event, url)}
        >
          {content}
        </a>
      ) : (
        <div className="flex min-w-0 items-start gap-2">{content}</div>
      )}
    </li>
  );
}

export function prStatusIndicator(
  pr: ThreadPr,
  provider: VcsStatusResult["sourceControlProvider"] | null | undefined,
  resolve: MessageResolver = mSource,
): PrStatusIndicator | null {
  if (!pr) return null;
  const term = changeRequestTermKind(sourceControlClients.get(provider?.kind).changeRequest);
  const state = resolvePullRequestState({ state: pr.state, isDraft: pr.isDraft === true }, resolve);
  const { label, tooltipLead } = prStatusLabels(
    pr.state === "open" && pr.isDraft === true ? "draft" : pr.state,
    term,
    pr.number,
    resolve,
  );
  return {
    label,
    colorClass: state.toneClassName,
    Icon: state.Icon,
    tooltip: resolve(msg`${{ tooltipLead }}: ${{ title: pr.title }}`),
    tooltipLead,
    tooltipTitle: pr.title,
    url: pr.url,
  };
}

export function ChangeRequestStatusIcon({
  state,
  isDraft = false,
  className,
}: Pick<NonNullable<ThreadPr>, "state"> & {
  readonly isDraft?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const m = useMessages();
  const presentation = resolvePullRequestState({ state, isDraft }, m);
  return <presentation.Icon className={className} />;
}

function PrStatusTooltipContent({ status }: { status: PrStatusIndicator }) {
  return (
    <span className="flex max-w-[min(34rem,calc(100vw-2rem))] items-stretch overflow-hidden">
      <span className="shrink-0 whitespace-nowrap pr-2 font-medium">{status.tooltipLead}</span>
      <span className="min-h-4 shrink-0 border-border/70 border-l" aria-hidden="true" />
      <span
        dir={textDirection(status.tooltipTitle)}
        className="line-clamp-3 min-w-0 pl-2 wrap-anywhere"
      >
        {status.tooltipTitle}
      </span>
    </span>
  );
}

export function resolveDisplayedThreadPr(input: {
  threadBranch: string | null;
  gitStatus: VcsStatusResult | null;
  linkedPullRequest?: ThreadLinkedPullRequest | null | undefined;
  linkedPullRequestStatus?: LinkedThreadPullRequestStatus | null | undefined;
  pullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
}): ThreadPr | null {
  const { threadBranch, gitStatus, linkedPullRequest, linkedPullRequestStatus } = input;
  if (linkedPullRequest != null) {
    return linkedPullRequestStatus?.pr ?? null;
  }
  if (
    threadBranch !== null &&
    gitStatus !== null &&
    gitStatus.refName === threadBranch &&
    gitStatus.pr?.state === "open" &&
    !isThreadPullRequestDismissed(input.pullRequests ?? [], gitStatus.pr.url)
  ) {
    return gitStatus.pr;
  }

  return null;
}

export function resolveDisplayedThreadPrProvider(input: {
  threadBranch: string | null;
  gitStatus: VcsStatusResult | null;
  linkedPullRequest?: ThreadLinkedPullRequest | null | undefined;
  linkedPullRequestStatus?: LinkedThreadPullRequestStatus | null | undefined;
}): VcsStatusResult["sourceControlProvider"] | undefined {
  const { gitStatus, linkedPullRequest, linkedPullRequestStatus } = input;
  if (linkedPullRequest != null) {
    return linkedPullRequestStatus?.sourceControlProvider;
  }
  if (resolveDisplayedThreadPr(input) !== null) {
    return gitStatus?.sourceControlProvider;
  }

  return undefined;
}

export function terminalStatusFromRunningIds(
  runningTerminalIds: ReadonlyArray<string>,
  resolve: MessageResolver = mSource,
): TerminalStatusIndicator | null {
  if (runningTerminalIds.length === 0) {
    return null;
  }
  return {
    label: resolve(msg("Terminal process running")),
    colorClass: "text-teal-600 dark:text-teal-300/90",
    pulse: true,
  };
}

function synchronizeTerminalPulse(event: AnimationEvent<SVGSVGElement>) {
  if (event.animationName !== "status-pulse") return;

  for (const animation of event.currentTarget.getAnimations()) {
    if ("animationName" in animation && animation.animationName === "status-pulse") {
      animation.startTime = 0;
    }
  }
}

export function ThreadTerminalStatusButton({
  threadRef,
  terminalIds,
  onThreadActivate,
}: {
  threadRef: ScopedThreadRef;
  terminalIds: readonly string[];
  onThreadActivate: (threadRef: ScopedThreadRef) => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const terminalId = terminalIds[0];
  if (terminalId === undefined) return null;
  const status = terminalStatusFromRunningIds(terminalIds, messages);
  const label = gt`${plural({ count: terminalIds.length }, { one: part`${{ count: terminalIds.length }} terminal process running. Open terminal`, other: part`${{ count: terminalIds.length }} terminal processes running. Open terminal` })}`;
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={label}
          data-testid={`sidebar-terminal-status-${threadRef.threadId}`}
          className={cn(
            "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-sm outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            status?.colorClass,
          )}
          onPointerEnter={preloadThreadTerminalDrawer}
          onFocus={preloadThreadTerminalDrawer}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            revealThreadTerminal(threadRef, terminalId, {
              sheetShown: readRightPanelSheetShown(threadRef),
            });
            onThreadActivate(threadRef);
          }}
        />
      }
      label={label}
    >
      <TerminalIcon
        className="size-3.5 motion-safe:animate-status-pulse"
        onAnimationStart={synchronizeTerminalPulse}
      />
    </SharedTooltipTrigger>
  );
}

export function ThreadWorktreeIndicator({
  thread,
}: {
  thread: Pick<SidebarThreadSummary, "id" | "branch" | "worktreePath">;
}) {
  const gt = useGT();
  const worktreePath = thread.worktreePath?.trim();
  if (!worktreePath) {
    return null;
  }

  const displayPath = formatWorktreePathForDisplay(worktreePath);
  const tooltip = thread.branch
    ? gt`Worktree: ${{ path: displayPath }} (${{ branch: thread.branch }})`
    : gt`Worktree: ${{ path: displayPath }}`;

  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={tooltip}
          data-testid={`thread-worktree-${thread.id}`}
          className="inline-flex items-center justify-center"
        />
      }
      side="top"
      label={tooltip}
    >
      <FolderGitIcon className="size-3.5 shrink-0 text-icon-muted" />
    </SharedTooltipTrigger>
  );
}

export function ThreadPickerStatus({ thread }: { thread: SidebarThreadSummary }) {
  const status = resolveThreadStatusPill({ thread });
  return (
    <span className="flex w-3.5 shrink-0">
      {status ? <ThreadStatusLabel status={status} iconOnly /> : null}
    </span>
  );
}

function ThreadStatusLabel({ status, iconOnly }: { status: ThreadStatusPill; iconOnly?: boolean }) {
  const m = useMessages();
  const gt = useGT();
  const label = m(status.label);
  const { kind } = status;
  const color = resolveThreadStatusPresentation(gt, { kind, preparing: false, goal: false });
  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={label}
          className={cn(
            "inline-flex items-center gap-1 text-3xs text-muted-foreground",
            color?.className,
          )}
        />
      }
      label={label}
    >
      <ThreadStatusIcon kind={kind} />
      {iconOnly ? null : <span className="hidden md:inline">{label}</span>}
    </SharedTooltipTrigger>
  );
}

export function ThreadRowLeadingStatus({ thread }: { thread: SidebarThreadSummary }) {
  const m = useMessages();
  const gt = useGT();
  const { leaseLiveStatus, rowRef } = useSidebarRowSubscriptionLease(false);
  // A new ref callback would detach and reattach the row, and each reattach sets lease state.
  const statusRef = useStableCallback((node: HTMLSpanElement | null) =>
    rowRef(node?.parentElement ?? null),
  );
  const threadProject = useProject(scopeProjectRef(thread.environmentId, thread.projectId));
  const threadProjectCwd = threadProject?.workspaceRoot ?? null;
  const gitCwd = thread.worktreePath ?? threadProjectCwd;
  const linkedPullRequest = useLinkedThreadPullRequest(
    thread.environmentId,
    thread.pullRequests,
    thread.branchPullRequest,
    leaseLiveStatus,
    thread.projectId,
  );
  const gitStatus = useEnvironmentQuery(
    leaseLiveStatus &&
      thread.linkedPullRequest == null &&
      (thread.branch != null || thread.worktreePath !== null) &&
      gitCwd !== null
      ? vcsEnvironment.status({
          environmentId: thread.environmentId,
          input: { cwd: gitCwd, includeRemote: false },
        })
      : null,
  );
  const visibleGitStatus = useRetainedValue(
    JSON.stringify([thread.environmentId, gitCwd]),
    gitStatus.data,
  );
  const displayedPrInput = {
    threadBranch: thread.branch,
    gitStatus: visibleGitStatus,
    linkedPullRequest: thread.linkedPullRequest,
    linkedPullRequestStatus: linkedPullRequest,
    pullRequests: thread.pullRequests,
  };
  const branchPr = resolveDisplayedThreadPr(displayedPrInput);
  const branchPrLinkedElsewhere = useBranchPullRequestLinkedElsewhere(
    thread.environmentId,
    thread,
    branchPr,
  );
  const pr = linkedPullRequest?.pr ?? (branchPrLinkedElsewhere ? null : branchPr);
  const prStatus = prStatusIndicator(
    pr,
    linkedPullRequest?.sourceControlProvider ?? resolveDisplayedThreadPrProvider(displayedPrInput),
    m,
  );
  const threadStatus = resolveThreadStatusPill({ thread, goal: thread.goal?.status === "active" });

  const pendingLink = pr === null ? resolveThreadCurrentPullRequestLink(thread.pullRequests) : null;

  return (
    <span
      ref={statusRef}
      className={
        prStatus || threadStatus ? "inline-flex shrink-0 items-center gap-1.5" : "contents"
      }
    >
      {prStatus && pr ? (
        <SharedTooltipTrigger
          render={
            <span
              aria-label={prStatus.tooltip}
              className={`inline-flex items-center justify-center ${prStatus.colorClass}`}
            />
          }
          label={
            <>
              <PrStatusTooltipContent status={prStatus} />
            </>
          }
        >
          <ChangeRequestStatusIcon state={pr.state} isDraft={pr.isDraft} className="size-3" />
        </SharedTooltipTrigger>
      ) : null}
      {pendingLink ? (
        <PullRequestGlyph.pullRequest
          className="size-3 text-muted-foreground"
          aria-label={gt`${select(
            { term: changeRequestTermKind(changeRequestTerminologyForUrl(pendingLink.url)) },
            {
              mr: "MR",
              cr: "change request",
              other: "PR",
            },
          )} #${{ number: pendingLink.number }}, status pending`}
        />
      ) : null}
      {threadStatus ? <ThreadStatusLabel status={threadStatus} /> : null}
    </span>
  );
}

export function ThreadRowTrailingStatus({ thread }: { thread: SidebarThreadSummary }) {
  const m = useMessages();
  const gt = useGT();
  const runningTerminalIds = useThreadRunningTerminalIds({
    environmentId: thread.environmentId,
    threadId: thread.id,
  });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const isRemoteThread = thread.environmentId !== primaryEnvironmentId;
  const remoteEnvLabel = useEnvironmentLabel(isRemoteThread ? thread.environmentId : null);
  const threadEnvironmentLabel = isRemoteThread
    ? (remoteEnvLabel ?? gt({ context: "machine location" })`Remote`)
    : null;
  const remoteMachine = useEnvironmentMachineKind(isRemoteThread ? thread.environmentId : null);
  const terminalStatus = terminalStatusFromRunningIds(runningTerminalIds, m);

  if (!terminalStatus && !isRemoteThread) {
    return null;
  }

  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      {terminalStatus ? (
        <SharedTooltipTrigger
          render={
            <span
              role="img"
              aria-label={terminalStatus.label}
              className={`inline-flex items-center justify-center ${terminalStatus.colorClass}`}
            />
          }
          label={terminalStatus.label}
        >
          <TerminalIcon
            className={`size-3 ${terminalStatus.pulse ? "motion-safe:animate-status-pulse" : ""}`}
            onAnimationStart={synchronizeTerminalPulse}
          />
        </SharedTooltipTrigger>
      ) : null}
      {isRemoteThread ? (
        <SharedTooltipTrigger
          render={
            <span
              aria-label={threadEnvironmentLabel ?? gt({ context: "machine location" })`Remote`}
              className="inline-flex items-center justify-center"
            />
          }
          label={threadEnvironmentLabel}
        >
          <EnvironmentMachineIcon
            kind={remoteMachine}
            className="size-3 text-muted-foreground/60"
          />
        </SharedTooltipTrigger>
      ) : null}
    </span>
  );
}

function donePrHoverColorClass(state: ThreadPullRequestBadge["state"]): string {
  switch (state) {
    case "draft":
      return "group-hover/sidebar-row:text-zinc-500 dark:group-hover/sidebar-row:text-zinc-400/80";
    case "open":
      return "group-hover/sidebar-row:text-emerald-600 dark:group-hover/sidebar-row:text-emerald-300/90";
    case "merged":
      return "group-hover/sidebar-row:text-violet-600 dark:group-hover/sidebar-row:text-violet-300/90";
    case "closed":
      return "group-hover/sidebar-row:text-red-600 dark:group-hover/sidebar-row:text-red-300/90";
  }
}

// Search rows are already buttons, so this renders the sidebar badge's look without its controls.
export function ThreadSearchPullRequestNumber({
  thread,
  query,
  enabled = true,
  done = false,
}: {
  thread: SidebarThreadSummary;
  query: string;
  enabled?: boolean;
  done?: boolean;
}) {
  const messages = useMessages();
  const match = findNamedThreadPullRequest(
    foldSearchQuery(query),
    threadSearchPullRequests(thread),
  );
  const matched = match !== undefined || pullRequestMatchesSearchQuery(thread, query);
  const linked = useLinkedThreadPullRequest(
    thread.environmentId,
    thread.pullRequests,
    thread.branchPullRequest,
    enabled && matched,
    thread.projectId,
  );
  const badge = useSharedThreadPullRequestBadge(
    thread.environmentId,
    thread.projectId,
    matched ? thread.pullRequests : undefined,
  );
  if (!matched) return null;
  const pr = linked?.pr ?? null;
  // Stored references already carry a number, so the badge shows before PR details load.
  const stored =
    resolveThreadCurrentPullRequestLink(thread.pullRequests) ??
    (thread.branchPullRequest != null &&
    (match
      ? referencesNameLink(match.references, thread.branchPullRequest.url)
      : pullRequestMatchesSearchQuery({ branchPullRequest: thread.branchPullRequest }, query))
      ? thread.branchPullRequest
      : null);
  const number = match?.number ?? pr?.number ?? stored?.number;
  const url = pr?.url ?? stored?.url;
  const matchesCurrent =
    match === undefined || (url !== undefined && referencesNameLink(match.references, url));
  // A branch PR can match search without belonging to the linked group, even at the same number.
  const inGroup =
    matchesCurrent ||
    visibleThreadPullRequests(thread.pullRequests ?? []).some(
      (link) => match !== undefined && referencesNameLink(match.references, link.url),
    );
  const presentation = resolveThreadPullRequestBadgePresentation(
    {
      badge: inGroup ? badge : null,
      number,
      url: matchesCurrent
        ? url
        : match?.references.find((reference) => /^https?:\/\//.test(reference)),
      status: matchesCurrent
        ? prStatusIndicator(pr, linked?.sourceControlProvider, messages)
        : null,
    },
    messages,
  );
  if (presentation === null) return null;
  // Only stacks omit the number in their accessible label.
  const label =
    number !== undefined && inGroup && badge?.kind === "stack"
      ? `#${number}, ${presentation.label}`
      : presentation.label;
  const state =
    badge && presentation.more > 0
      ? badge.state
      : pr === null || !matchesCurrent
        ? null
        : pr.state === "open" && pr.isDraft
          ? "draft"
          : pr.state;
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 text-xs tabular-nums",
        done
          ? cn("text-secondary-label transition-colors", state && donePrHoverColorClass(state))
          : state === null
            ? "text-muted-foreground"
            : presentation.toneClassName,
      )}
    >
      {number !== undefined ? (
        <>
          <span className="font-mono">#{number}</span>
          {presentation.more > 0 ? <span className="opacity-60">+{presentation.more}</span> : null}
        </>
      ) : (
        <>
          {/* text-current opts out of the command palette's muted icon color. */}
          <presentation.Icon aria-hidden className="size-3 shrink-0 text-current" />
          <span>{presentation.text}</span>
        </>
      )}
    </span>
  );
}
