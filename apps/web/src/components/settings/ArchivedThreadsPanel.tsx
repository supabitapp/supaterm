import { textDirection } from "~/textDirection";
import { foldSearchText } from "@supaterm/shared/path";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import type { ContextMenuSource } from "@supaterm/contracts/ipc";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { settingsScopeEnvironmentLabels } from "./settingsScopeAxis";
import { Spinner } from "~/components/ui/spinner";
import { ArchiveIcon, ArchiveXIcon, SearchIcon, TrashIcon, XIcon } from "@supaterm/icons";
import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import { presentThreadShell } from "@supaterm/client-runtime/state/shell";
import { threadSearchSubject } from "@supaterm/client-runtime/state/thread-search";
import {
  foldSearchQuery,
  projectSearchPathTerm,
  scoreThreadSearch,
} from "@supaterm/shared/paletteSearch";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useState } from "react";
import { observeIntersection } from "~/lib/observeIntersection";
import { useSettingsScope } from "./SettingsScopeContext";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useClientSettings } from "../../hooks/useSettings";
import { readLocalApi } from "../../localApi";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { RelativeTime } from "../RelativeTime";
import { deleteSelectedThreadEntries } from "../../lib/threadBatchDelete";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Separator } from "../ui/separator";
import { Table, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { PageEmptyState } from "../PageEmptyState";
import { ProjectFavicon } from "../ProjectFavicon";
import {
  EMPTY_ROW_SELECTION,
  type RowSelection,
  selectRow,
  setRowsSelected,
} from "./ArchivedThreadsPanel.logic";
import { T, useGT, useMessages, msg, Var, plural, part, type M } from "gt-react";

function toastFailure(title: string, failure: AsyncResult.Failure<unknown, unknown>, m: M) {
  if (isAtomCommandInterrupted(failure)) return;
  const error = squashAtomCommandFailure(failure);
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description:
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : m(msg("An error occurred.")),
    }),
  );
}

const ARCHIVED_ROW_CHUNK_SIZE = 50;
const ESTIMATED_ARCHIVED_ROW_PX = 41;

// Thousands of archived threads would mount at once, so each chunk of rows mounts only near the
// visible part of the settings scroller and otherwise keeps its last measured height.
function ArchivedThreadChunk(props: {
  readonly rowCount: number;
  readonly initiallyMounted: boolean;
  readonly renderRows: () => ReactNode;
}) {
  const { rowCount } = props;
  const [view, setView] = useState({
    near: props.initiallyMounted,
    rowHeight: ESTIMATED_ARCHIVED_ROW_PX,
  });
  return (
    <tbody
      ref={(node) => {
        if (!node) return;
        return observeIntersection(
          node,
          (entry) =>
            setView({
              near: entry.isIntersecting,
              rowHeight: entry.boundingClientRect.height / rowCount,
            }),
          { root: node.closest("[data-settings-page-scroll]"), rootMargin: "1200px 0px" },
        );
      }}
      className="[&:last-child_tr:last-child]:border-0"
    >
      {view.near ? (
        props.renderRows()
      ) : (
        <tr aria-hidden className="border-b">
          <td style={{ height: view.rowHeight * rowCount }} />
        </tr>
      )}
    </tbody>
  );
}

export function ArchivedThreadsPanel() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const { scope, groups: projectGroups, environments } = useSettingsScope();
  const { unarchiveThreads, deleteThread } = useThreadActions();
  const confirmThreadDelete = useClientSettings((settings) => settings.confirmThreadDelete);
  const {
    snapshots: archivedSnapshots,
    error: archiveError,
    isLoading: isLoadingArchive,
  } = useArchivedThreadSnapshots(scope.environmentIds);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<RowSelection>(EMPTY_ROW_SELECTION);
  const [isDeleting, setIsDeleting] = useState(false);
  const [dismissedArchives, setDismissedArchives] = useState(HashMap.empty<string, string>);

  const { rows: archivedRows, hasMultipleEnvironments } = (() => {
    const selectedProjectKeys =
      scope.kind === "project" || scope.kind === "checkout"
        ? new Set(scope.members.map((member) => `${member.environmentId}:${member.id}`))
        : null;
    const projectsByEnvironmentAndId = new Map(
      archivedSnapshots.flatMap(({ environmentId, snapshot }) =>
        snapshot.projects
          .filter(
            (project) =>
              selectedProjectKeys === null ||
              selectedProjectKeys.has(`${environmentId}:${project.id}`),
          )
          .map(
            (project) =>
              [
                `${environmentId}:${project.id}`,
                {
                  ...project,
                  environmentId,
                  searchPath: projectSearchPathTerm(project.workspaceRoot),
                },
              ] as const,
          ),
      ),
    );
    const environmentLabels = new Map(
      environments.map((environment) => {
        const { primary, secondary } = settingsScopeEnvironmentLabels(environment, environments);
        return [environment.environmentId, secondary ? `${primary} (${secondary})` : primary];
      }),
    );
    const threads = archivedSnapshots.flatMap(({ environmentId, snapshot }) =>
      snapshot.threads.flatMap((thread) => {
        const project = projectsByEnvironmentAndId.get(`${environmentId}:${thread.projectId}`);
        return project ? [{ thread: presentThreadShell(environmentId, thread), project }] : [];
      }),
    );
    const hasMultipleEnvironments =
      new Set(threads.map(({ thread }) => thread.environmentId)).size > 1;
    const logicalGroupsByProjectKey = new Map(
      projectGroups.flatMap((group) =>
        group.memberProjectRefs.map(
          (member) => [`${member.environmentId}:${member.projectId}`, group] as const,
        ),
      ),
    );
    return {
      hasMultipleEnvironments,
      rows: threads
        .map(({ thread, project }) => {
          const ref = scopeThreadRef(thread.environmentId, thread.id);
          const logicalGroup = hasMultipleEnvironments
            ? logicalGroupsByProjectKey.get(`${project.environmentId}:${project.id}`)
            : undefined;
          return {
            key: scopedThreadKey(ref),
            ref,
            thread,
            title: thread.title,
            archivedAt: thread.archivedAt ?? thread.createdAt,
            createdAt: thread.createdAt,
            project,
            projectTitle: logicalGroup?.displayName ?? project.title,
            environmentLabel: environmentLabels.get(thread.environmentId) ?? thread.environmentId,
          };
        })
        .toSorted(
          (left, right) =>
            right.archivedAt.localeCompare(left.archivedAt) || right.key.localeCompare(left.key),
        ),
    };
  })();
  const rows = HashMap.isEmpty(dismissedArchives)
    ? archivedRows
    : archivedRows.filter(
        (row) => !Option.contains(HashMap.get(dismissedArchives, row.key), row.archivedAt),
      );
  type ArchivedThreadRow = (typeof rows)[number];

  const showProject = scope.kind !== "project" && scope.kind !== "checkout";
  const needle = foldSearchText(query.trim());
  const visibleRows = (() => {
    if (needle === "") return rows;
    const foldedQuery = foldSearchQuery(query);
    const matches = (text: string) => foldSearchText(text).includes(needle);
    let matched: ArchivedThreadRow[] = [];
    // As in rankSearchItems, only try typos without a strong match. Keep archive order.
    for (const typos of [false, true]) {
      let strong = false;
      matched = [];
      for (const row of rows) {
        if (
          matches(row.projectTitle) ||
          matches(row.project.searchPath) ||
          (hasMultipleEnvironments && matches(row.environmentLabel))
        ) {
          strong = true;
          matched.push(row);
          continue;
        }
        if (!foldedQuery) continue;
        const match = scoreThreadSearch(
          foldedQuery,
          threadSearchSubject(
            row.thread,
            row.projectTitle,
            hasMultipleEnvironments ? row.environmentLabel : undefined,
          ),
          0,
          { typos, picks: false },
        );
        if (match?.strong) strong = true;
        if (match) matched.push(row);
      }
      if (strong || !foldedQuery) break;
    }
    return matched;
  })();
  const visibleKeys = visibleRows.map((row) => row.key);
  const selectedRows = visibleRows.filter((row) => selection.keys.has(row.key));
  const allVisibleSelected = visibleRows.length > 0 && selectedRows.length === visibleRows.length;

  const unarchiveRows = async (targets: readonly ArchivedThreadRow[]) => {
    const batch = new Map(targets.map((row) => [row.key, row.archivedAt]));
    const remaining = setRowsSelected(selection, [...batch.keys()], false);
    setSelection(remaining);
    setDismissedArchives(HashMap.setMany(batch));
    const outcomes = await unarchiveThreads(
      targets.map((row) => row.ref),
      (failed) => {
        const key = scopedThreadKey(failed);
        setDismissedArchives(
          HashMap.modifyAt(
            key,
            Option.filter((archivedAt: string) => archivedAt !== batch.get(key)),
          ),
        );
      },
    );
    const retryKeys = outcomes.flatMap(({ target, result }) => {
      const key = scopedThreadKey(target);
      return result._tag === "Failure" && selection.keys.has(key) ? [key] : [];
    });
    if (retryKeys.length > 0) {
      setSelection((current) =>
        current === remaining ? setRowsSelected(current, retryKeys, true) : current,
      );
    }
    const failure = outcomes.find(
      ({ result }) => result._tag === "Failure" && !isAtomCommandInterrupted(result),
    )?.result;
    if (failure?._tag === "Failure") {
      toastFailure(
        gt`${plural({ count: targets.length }, { one: "Failed to unarchive thread", other: "Failed to unarchive threads" })}`,
        failure,
        m,
      );
    }
  };

  const deleteRows = async (targets: readonly ArchivedThreadRow[]) => {
    const api = readLocalApi();
    if (confirmThreadDelete && api) {
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(
          [
            targets.length === 1
              ? gt`Delete thread "${{ title: targets[0]?.title }}"?`
              : gt`${plural({ count: targets.length }, { one: part`Delete ${{ formatted: targets.length.toLocaleString() }} thread?`, other: part`Delete ${{ formatted: targets.length.toLocaleString() }} threads?` })}`,
            gt`This permanently clears conversation history.`,
          ].join("\n"),
          { variant: "destructive" },
        ),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return;
    }
    setIsDeleting(true);
    const { deletedThreadKeys, firstFailure } = await deleteSelectedThreadEntries({
      entries: targets.map((row) => ({ threadKey: row.key, ref: row.ref })),
      delete: (entry, deletedKeys) => deleteThread(entry.ref, { deletedThreadKeys: deletedKeys }),
    });
    setIsDeleting(false);
    setSelection((current) => setRowsSelected(current, [...deletedThreadKeys], false));
    if (firstFailure) {
      toastFailure(
        gt`${plural({ count: targets.length }, { one: "Failed to delete thread", other: "Failed to delete threads" })}`,
        firstFailure,
        m,
      );
    }
  };

  const openRowMenu = async (
    row: ArchivedThreadRow,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const targets = selection.keys.has(row.key) && selectedRows.length > 1 ? selectedRows : [row];

    const clicked = await settlePromise(() =>
      api.contextMenu.show(
        [
          {
            id: "unarchive",
            label:
              targets.length > 1 ? gt`Unarchive (${{ count: targets.length }})` : gt`Unarchive`,
            disabled: isDeleting,
          },
          {
            id: "delete",
            label: targets.length > 1 ? gt`Delete (${{ count: targets.length }})` : gt`Delete`,
            destructive: true,
            disabled: isDeleting,
          },
        ],
        position,
        source,
      ),
    );
    if (clicked._tag === "Failure") {
      toastFailure(gt`Archived thread action failed`, clicked, m);
      return;
    }
    if (clicked.value === "unarchive") await unarchiveRows(targets);
    if (clicked.value === "delete") await deleteRows(targets);
  };

  const renderRow = (row: ArchivedThreadRow) => {
    const selected = selection.keys.has(row.key);
    return (
      <TableRow
        key={row.key}
        className="group/row @max-sm/archive:relative"
        data-state={selected ? "selected" : undefined}
        onMouseDown={(event) => {
          if (event.shiftKey) event.preventDefault();
        }}
        onClick={(event) => {
          // The checkbox and its hidden input select the row themselves.
          if (
            event.target instanceof Element &&
            event.target.closest("[data-slot=checkbox], input")
          ) {
            return;
          }
          setSelection((current) => selectRow(current, row.key, visibleKeys, event.shiftKey));
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          void openRowMenu(row, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
        }}
      >
        <TableCell>
          <span className="ms-1 flex size-6 items-center justify-center">
            <Checkbox
              aria-label={gt`Select ${{ title: row.title }}`}
              checked={selected}
              onCheckedChange={(_checked, details) =>
                setSelection((current) =>
                  selectRow(
                    current,
                    row.key,
                    visibleKeys,
                    details.event instanceof MouseEvent && details.event.shiftKey,
                  ),
                )
              }
            />
          </span>
        </TableCell>
        <TableCell>
          <SharedTooltipTrigger
            label={row.title}
            render={
              <span
                className="block truncate text-sm text-foreground @max-sm/archive:line-clamp-2 @max-sm/archive:whitespace-normal @max-sm/archive:wrap-anywhere"
                dir={textDirection(row.title)}
              />
            }
          >
            {row.title}
          </SharedTooltipTrigger>
          {showProject || hasMultipleEnvironments ? (
            <span className="block truncate text-muted-foreground @3xl/archive:hidden">
              {showProject ? (
                <bdi dir={textDirection(row.projectTitle)}>{row.projectTitle}</bdi>
              ) : null}
              {showProject && hasMultipleEnvironments ? " · " : null}
              {hasMultipleEnvironments ? (
                <bdi dir={textDirection(row.environmentLabel)}>{row.environmentLabel}</bdi>
              ) : null}
            </span>
          ) : null}
        </TableCell>
        {showProject ? (
          <TableCell className="hidden @3xl/archive:table-cell">
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <ProjectFavicon project={row.project} />
              <span className="truncate" dir={textDirection(row.projectTitle)}>
                {row.projectTitle}
              </span>
            </span>
          </TableCell>
        ) : null}
        {hasMultipleEnvironments ? (
          <TableCell className="hidden @3xl/archive:table-cell">
            <span
              className="block truncate text-muted-foreground"
              dir={textDirection(row.environmentLabel)}
            >
              {row.environmentLabel}
            </span>
          </TableCell>
        ) : null}
        <TableCell className="text-right">
          <span className="block tabular-nums text-muted-foreground @max-sm/archive:mt-8 @max-sm/archive:whitespace-normal">
            <RelativeTime timestamp={row.archivedAt} />
          </span>
        </TableCell>
        <TableCell className="hidden text-right @xl/archive:table-cell">
          <span className="tabular-nums text-muted-foreground">
            <RelativeTime timestamp={row.createdAt} />
          </span>
        </TableCell>
        <TableCell>
          <span className="-my-0.5 flex justify-end gap-1 opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 group-focus-within/row:opacity-100 pointer-coarse:gap-4 pointer-coarse:opacity-100 @max-sm/archive:absolute @max-sm/archive:end-2 @max-sm/archive:top-2 @max-sm/archive:opacity-100">
            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={gt`Unarchive ${{ title: row.title }}`}
                  disabled={isDeleting}
                  onClick={(event) => {
                    event.stopPropagation();
                    void unarchiveRows([row]);
                  }}
                  size="icon-sm"
                  type="button"
                  variant="ghost-muted"
                >
                  <ArchiveXIcon />
                </Button>
              }
              label={gt`Unarchive`}
            />
            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={gt`Delete ${{ title: row.title }}`}
                  disabled={isDeleting}
                  onClick={(event) => {
                    event.stopPropagation();
                    void deleteRows([row]);
                  }}
                  size="icon-sm"
                  type="button"
                  variant="ghost-destructive"
                >
                  <TrashIcon />
                </Button>
              }
              label={<T context="verb, deletes a thread">Delete</T>}
            />
          </span>
        </TableCell>
      </TableRow>
    );
  };

  if (rows.length === 0 && !isLoadingArchive && !archiveError) {
    return (
      <SettingsPageContainer className="min-h-full">
        <SettingsSection
          id={searchableSetting("archive").id}
          title={searchableSetting("archive").title}
          hideTitle
          variant="plain"
          className="flex flex-1 flex-col justify-center"
        >
          <PageEmptyState
            icon={<ArchiveIcon />}
            title={gt`No archived threads`}
            description={gt`Threads you archive stay here and can be restored at any time.`}
          >
            <dl className="flex flex-col gap-1 text-balance text-xs text-muted-foreground">
              <dt className="font-medium text-foreground">{gt`Archive a thread`}</dt>
              <dd>{gt`From its menu in the sidebar.`}</dd>
            </dl>
          </PageEmptyState>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  if (rows.length === 0) {
    return (
      <SettingsPageContainer>
        <SettingsSection
          id={isLoadingArchive ? undefined : searchableSetting("archive").id}
          title={searchableSetting("archive").title}
        >
          <SettingsRow
            title={
              <span className="inline-flex items-center gap-2">
                {isLoadingArchive ? (
                  <Spinner size="sm" tone="muted" />
                ) : (
                  <ArchiveIcon className="size-3.5 text-muted-foreground" />
                )}
                {isLoadingArchive
                  ? gt`Loading archived threads`
                  : gt`Could not load archived threads`}
              </span>
            }
            description={isLoadingArchive ? gt`Checking connected environments.` : archiveError}
          />
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  return (
    <SettingsPageContainer className="@container/archive">
      <SettingsSection
        id={searchableSetting("archive").id}
        title={searchableSetting("archive").title}
        headerAction={
          <div className="flex items-center gap-3">
            <span className="hidden text-xs tabular-nums text-muted-foreground @lg/archive:inline">
              {needle === ""
                ? gt`${plural({ count: rows.length }, { one: part`${{ formatted: rows.length.toLocaleString() }} thread`, other: part`${{ formatted: rows.length.toLocaleString() }} threads` })}`
                : gt`${{ visible: visibleRows.length.toLocaleString() }} of ${{ total: rows.length.toLocaleString() }}`}
            </span>
            <InputGroup className="w-[100cqw] @sm/archive:w-40 @lg/archive:w-52">
              <InputGroupAddon>
                <SearchIcon aria-hidden className="size-3" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label={gt`Search archived threads`}
                onChange={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || query === "") return;
                  event.preventDefault();
                  event.stopPropagation();
                  setQuery("");
                }}
                placeholder={gt({ context: "placeholder" })`Search`}
                size="sm"
                type="search"
                value={query}
              />
            </InputGroup>
          </div>
        }
      >
        <div className="overflow-hidden rounded-[inherit]">
          <Table aria-label={gt`Archived threads`} className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-11">
                  <span className="ms-1 flex size-6 items-center justify-center">
                    <Checkbox
                      aria-label={gt`Select all`}
                      checked={allVisibleSelected}
                      disabled={visibleRows.length === 0}
                      indeterminate={selectedRows.length > 0 && !allVisibleSelected}
                      onCheckedChange={() =>
                        setSelection((current) =>
                          setRowsSelected(current, visibleKeys, !allVisibleSelected),
                        )
                      }
                    />
                  </span>
                </TableHead>
                <TableHead>
                  <T context="table column">Thread</T>
                </TableHead>
                {showProject ? (
                  <TableHead className="hidden w-40 @3xl/archive:table-cell">
                    <T context="table column">Project</T>
                  </TableHead>
                ) : null}
                {hasMultipleEnvironments ? (
                  <TableHead className="hidden w-36 @3xl/archive:table-cell">
                    <T context="table column">Environment</T>
                  </TableHead>
                ) : null}
                <TableHead className="w-24 text-right @max-sm/archive:w-20">
                  <T context="table column, when the thread was archived">Archived</T>
                </TableHead>
                <TableHead className="hidden w-24 text-right @xl/archive:table-cell">
                  <T context="table column, when the thread was created">Created</T>
                </TableHead>
                <TableHead className="w-px @sm/archive:w-20 @sm/archive:pointer-coarse:w-24">
                  <span className="sr-only">
                    <T context="table column">Actions</T>
                  </span>
                </TableHead>
              </TableRow>
            </TableHeader>
            {Array.from(
              { length: Math.ceil(visibleRows.length / ARCHIVED_ROW_CHUNK_SIZE) },
              (_, chunkIndex) => {
                const start = chunkIndex * ARCHIVED_ROW_CHUNK_SIZE;
                const chunk = visibleRows.slice(start, start + ARCHIVED_ROW_CHUNK_SIZE);
                return (
                  <ArchivedThreadChunk
                    key={chunkIndex}
                    rowCount={chunk.length}
                    initiallyMounted={chunkIndex === 0}
                    renderRows={() => chunk.map(renderRow)}
                  />
                );
              },
            )}
          </Table>
          {visibleRows.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-muted-foreground wrap-anywhere">
              <T>
                No archived threads match “<Var>{query.trim()}</Var>”.
              </T>
            </p>
          ) : null}
        </div>
      </SettingsSection>
      {selectedRows.length > 0 ? (
        <div
          role="toolbar"
          aria-label={gt`Selected archived threads`}
          className="sticky bottom-4 flex items-center gap-1 self-center rounded-lg border bg-popover p-1 ps-3 shadow-lg/5 transition-[opacity,translate] duration-150 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none"
        >
          <span className="me-2 text-xs tabular-nums text-muted-foreground">
            {gt`${{ count: selectedRows.length }} selected`}
          </span>
          <Button
            disabled={isDeleting}
            onClick={() => void unarchiveRows(selectedRows)}
            size="xs"
            type="button"
            variant="ghost"
          >
            <ArchiveXIcon />
            <T>Unarchive</T>
          </Button>
          <Button
            disabled={isDeleting}
            onClick={() => void deleteRows(selectedRows)}
            size="xs"
            type="button"
            variant="ghost-destructive"
          >
            {isDeleting ? <Spinner /> : <TrashIcon />}
            <T context="verb, deletes a thread">Delete</T>
          </Button>
          <Separator orientation="vertical" className="mx-1 h-4" />
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label={gt`Clear selection`}
                  onClick={() => setSelection(EMPTY_ROW_SELECTION)}
                  size="icon-xs"
                  type="button"
                  variant="ghost-muted"
                >
                  <XIcon />
                </Button>
              }
            />
            <TooltipPopup side="top">
              <T>Clear selection</T>
            </TooltipPopup>
          </Tooltip>
        </div>
      ) : null}
    </SettingsPageContainer>
  );
}
