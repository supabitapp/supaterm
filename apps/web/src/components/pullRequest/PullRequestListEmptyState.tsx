import { graphemePrefix } from "@supaterm/shared/graphemes";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { PlusIcon, SearchIcon } from "@supaterm/icons";

import { openCommandPalette } from "../../commandPaletteBus";
import { Button } from "../ui/button";
import { PullRequestListGhost } from "./PullRequestGhosts";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { PullRequestGlyph } from "./pullRequestIcons";
import { part, plural, T, useGT, Var } from "gt-react";
import type { ReactNode } from "react";

function shortQuery(query: string): string {
  return query.length <= 48 ? query : `${graphemePrefix(query, 48).trimEnd()}…`;
}

export function SearchEmptyState({
  icon,
  title,
  query,
  hint,
  action,
  refreshing,
  onClearQuery,
  onRefresh,
}: {
  icon: ReactNode;
  title: ReactNode;
  query: string;
  hint: ReactNode;
  action?: ReactNode;
  refreshing: boolean;
  onClearQuery: () => void;
  onRefresh: () => void;
}) {
  const gt = useGT();
  return (
    <Empty>
      <EmptyMedia variant="icon">{icon}</EmptyMedia>
      <EmptyHeader className="max-w-[min(100%,24rem)]">
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription className="max-w-full">
          <span className="flex max-w-full justify-center">
            <T>
              “
              <span dir="auto" className="line-clamp-1 min-w-0 text-start break-all">
                <Var>{query}</Var>
              </span>
              ”
            </T>
          </span>
          {hint}
        </EmptyDescription>
      </EmptyHeader>
      <div className="flex flex-wrap justify-center gap-2">
        {action}
        <Button size="sm" variant="outline" onClick={onClearQuery}>
          <SearchIcon className="size-3.5" />
          <T>Clear search</T>
        </Button>
        <Button size="sm" variant="outline" disabled={refreshing} onClick={onRefresh}>
          <RefreshIcon size="sm" refreshing={refreshing} />
          {refreshing ? gt`Checking…` : gt`Check again`}
        </Button>
      </div>
    </Empty>
  );
}

function PullRequestEmptyMedia() {
  return (
    <EmptyMedia variant="icon">
      <PullRequestGlyph.pullRequest />
    </EmptyMedia>
  );
}

export function PullRequestListEmptyState({
  query,
  filtered,
  searching,
  listErrors,
  hasProjects,
  canLoadMore,
  loadingMore,
  refreshing,
  onClearQuery,
  onLoadMore,
  onRefresh,
}: {
  query: string;
  filtered: boolean;
  searching: boolean;
  listErrors: ReadonlyArray<{ readonly message: string }>;
  hasProjects: boolean;
  canLoadMore: boolean;
  loadingMore: boolean;
  refreshing: boolean;
  onClearQuery: () => void;
  onLoadMore: () => void;
  onRefresh: () => void;
}) {
  const gt = useGT();
  const shownQuery = shortQuery(query);
  const loadMoreButton = canLoadMore ? (
    <Button size="sm" variant="outline" disabled={loadingMore} onClick={onLoadMore}>
      {loadingMore ? gt`Loading…` : gt`Load more pull requests`}
    </Button>
  ) : null;
  if (!hasProjects) {
    return (
      <Empty>
        <PullRequestEmptyMedia />
        <EmptyHeader>
          <EmptyTitle>
            <T>No projects in this workspace</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>Add a project, and the pull requests from its repository appear here.</T>
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size="sm" onClick={() => openCommandPalette({ open: "add-project" })}>
            <PlusIcon className="size-3.5" />
            <T>Add project</T>
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  if (searching) {
    return (
      <PullRequestListGhost
        rows={5}
        caption={gt`Searching every host for “${{ query: shownQuery }}”`}
      />
    );
  }

  const listError = listErrors[0];
  const otherErrorCount = listErrors.length - 1;
  const errorDetail =
    listError === undefined || otherErrorCount === 0
      ? listError?.message
      : gt`${{ error: listError.message }} ${plural(
          { count: otherErrorCount },
          {
            one: part`${{ count: otherErrorCount }} more project could not be searched.`,
            other: part`${{ count: otherErrorCount }} more projects could not be searched.`,
          },
        )}`;

  if (query.length > 0) {
    return (
      <SearchEmptyState
        icon={<PullRequestGlyph.pullRequest />}
        title={listError ? <T>Could not finish searching</T> : <T>No pull requests match</T>}
        query={shownQuery}
        hint={
          searchError === undefined ? (
            canLoadMore ? (
              <T>
                Nothing loaded so far matches it. Load more pull requests to search older ones, or
                try fewer words.
              </T>
            ) : (
              <T>
                The hosts were searched for it. Try fewer words, or search by number, author or
                branch.
              </T>
            )
          ) : otherErrorCount === 0 ? (
            searchError.message
          ) : (
            gt`${{ error: searchError.message }} ${plural(
              { count: otherErrorCount },
              {
                one: part`${{ count: otherErrorCount }} more project could not be searched.`,
                other: part`${{ count: otherErrorCount }} more projects could not be searched.`,
              },
            )}`
          )
        }
        action={loadMoreButton}
        refreshing={refreshing}
        onClearQuery={onClearQuery}
        onRefresh={onRefresh}
      />
    );
  }

  return (
    <Empty>
      <PullRequestEmptyMedia />
      <EmptyHeader>
        <EmptyTitle>
          {listError
            ? gt`Could not load pull requests`
            : filtered
              ? gt`Nothing under these filters`
              : gt`No pull requests`}
        </EmptyTitle>
        <EmptyDescription>
          {errorDetail ??
            (filtered
              ? gt`Widen the state, involvement or project filter to see more.`
              : gt`Pull requests from every project in this workspace appear here.`)}
        </EmptyDescription>
      </EmptyHeader>
      <div className="flex flex-wrap justify-center gap-2">
        {loadMoreButton}
        <Button size="sm" variant="outline" disabled={refreshing} onClick={onRefresh}>
          <RefreshIcon size="sm" refreshing={refreshing} />
          {refreshing ? gt`Checking…` : gt`Check again`}
        </Button>
      </div>
    </Empty>
  );
}
