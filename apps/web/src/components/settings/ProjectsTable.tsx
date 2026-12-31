import { useAtomValue } from "@effect/atom-react";
import { lastActiveTime, sortByLastActive } from "@supaterm/client-runtime/state/thread-sort";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import { ChevronRightIcon, Trash2Icon } from "@supaterm/icons";
import { rankByName } from "@supaterm/shared/searchRanking";
import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useRemoveProjectMembers } from "../../hooks/useRemoveProjectMembers";
import { projectGroupsSpanEnvironments } from "../../sidebarProjectGrouping";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { environmentThreadShells } from "../../state/threads";
import { textDirection } from "../../textDirection";
import { ProjectFavicon } from "../ProjectFavicon";
import { RelativeTime } from "../RelativeTime";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SearchField } from "../ui/search-field";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  SortableTableHead,
  type SortDirection,
  Table,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/table";
import { LazyTableRows } from "./LazyTableRows";
import { scopeProjectSettingsGroup } from "./ProjectSettingsPanel.logic";
import { SettingsGroup } from "./SettingsGroup";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  projectScopeMenuGroups,
  SCOPE_SEARCH_THRESHOLD,
  selectProjectAxis,
  settingsScopeProjectMachines,
} from "./settingsScopeAxis";

const ESTIMATED_PROJECT_ROW_PX = 57;
const WIDE_COLUMN = "hidden @xl/projects:table-cell";

type ProjectSort = {
  readonly column: "name" | "lastActive";
  readonly direction: SortDirection;
};

const flip = (direction: SortDirection): SortDirection =>
  direction === "ascending" ? "descending" : "ascending";

function useProjectRows() {
  const { search, groups } = useSettingsScope();
  const { environments } = useEnvironments();
  const lastActiveTimes = useAtomValue(environmentThreadShells.projectLastActiveTimesAtom);
  const inScope = (member: { readonly environmentId: string }) =>
    search.machine === undefined || member.environmentId === search.machine;
  return projectScopeMenuGroups(groups, search).map((group) => ({
    group,
    members: group.memberProjects.filter(inScope),
    environments: settingsScopeProjectMachines(group, environments).join(", "),
    lastActive: lastActiveTime(lastActiveTimes, group.memberProjectRefs.filter(inScope)),
  }));
}

type ProjectRowEntry = ReturnType<typeof useProjectRows>[number];

export function ProjectsTable() {
  const gt = useGT();
  const { search, groups } = useSettingsScope();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ProjectSort>({ column: "name", direction: "ascending" });
  const editableIds = useEnvironmentsWithScope(
    groups.flatMap((group) => group.memberProjects),
    AuthOrchestrationOperateScope,
  );
  const rows = useProjectRows();
  const showEnvironment = search.machine === undefined && projectGroupsSpanEnvironments(groups);
  const searching = query.trim() !== "";
  const sorted =
    sort.column === "lastActive"
      ? sortByLastActive(rows, sort.direction)
      : sort.direction === "descending"
        ? rows.toReversed()
        : rows;
  const visible = rankByName(
    sorted,
    query,
    (row) => row.group.displayName,
    (row) => `${row.environments} ${row.group.workspaceRoot}`,
  );
  const directionOf = (column: ProjectSort["column"]) =>
    sort.column === column ? sort.direction : null;
  // Search results come best match first, so their headers do not sort.
  const sortBy = (column: ProjectSort["column"], first: SortDirection) =>
    searching
      ? null
      : () => setSort({ column, direction: sort.column === column ? flip(sort.direction) : first });

  return (
    <div className="space-y-2">
      {searching || rows.length > SCOPE_SEARCH_THRESHOLD ? (
        <SearchField label={gt`Search projects`} value={query} onValueChange={setQuery} />
      ) : null}
      <SettingsGroup>
        <div className="@container/projects overflow-hidden rounded-[inherit]">
          <Table aria-label={gt`Your projects`} className="table-fixed">
            <TableHeader>
              <TableRow>
                <SortableTableHead
                  direction={directionOf("name")}
                  onSort={sortBy("name", "ascending")}
                >
                  <span className="ms-2">
                    <T context="table column">Project</T>
                  </span>
                </SortableTableHead>
                {showEnvironment ? (
                  <TableHead className={`w-36 ${WIDE_COLUMN}`}>
                    <T context="table column">Environment</T>
                  </TableHead>
                ) : null}
                <SortableTableHead
                  direction={directionOf("lastActive")}
                  onSort={sortBy("lastActive", "descending")}
                  align="end"
                  className="w-28"
                >
                  <T context="table column, when someone last used the project">Last active</T>
                </SortableTableHead>
                <TableHead className="w-10 sm:w-18">
                  <span className="sr-only">
                    <T context="table column">Actions</T>
                  </span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <LazyTableRows
              items={visible}
              estimatedRowHeight={ESTIMATED_PROJECT_ROW_PX}
              renderRow={(row) => (
                <ProjectRow
                  key={row.group.projectKey}
                  row={row}
                  showEnvironment={showEnvironment}
                  canRemove={row.members.every((member) => editableIds.has(member.environmentId))}
                />
              )}
            />
          </Table>
          {visible.length === 0 ? (
            <p role="status" className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
              {gt`No matches found.`}
            </p>
          ) : null}
        </div>
      </SettingsGroup>
    </div>
  );
}

function ProjectRow({
  row: { group, members, environments, lastActive },
  showEnvironment,
  canRemove,
}: {
  readonly row: ProjectRowEntry;
  readonly showEnvironment: boolean;
  readonly canRemove: boolean;
}) {
  const gt = useGT();
  const { search, selectScope } = useSettingsScope();
  const removeProjectMembers = useRemoveProjectMembers();
  const open = () => selectScope(selectProjectAxis(search, group.projectKey));
  const scopedGroup = scopeProjectSettingsGroup(group, members);
  return (
    <TableRow
      className="group/row cursor-pointer"
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button")) return;
        open();
      }}
    >
      <TableCell>
        <span className="ms-2 my-0.5 flex min-w-0 items-center gap-3">
          <ProjectFavicon project={group} className="size-5 shrink-0" defer />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={open}
                dir={textDirection(group.displayName)}
                className="min-w-0 cursor-pointer truncate rounded-sm text-start text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {group.displayName}
              </button>
              {group.archived ? (
                <Badge variant="outline">{gt({ context: "project state" })`Archived`}</Badge>
              ) : null}
            </span>
            {showEnvironment ? (
              <span
                className="truncate text-muted-foreground @xl/projects:hidden"
                dir={textDirection(environments)}
              >
                {environments}
              </span>
            ) : null}
            <span className="flex min-w-0 text-muted-foreground">
              <MiddleTruncate dir="ltr" value={group.workspaceRoot} />
            </span>
          </span>
        </span>
      </TableCell>
      {showEnvironment ? (
        <TableCell className={WIDE_COLUMN}>
          <SharedTooltipTrigger
            label={environments}
            render={
              <span
                className="block truncate text-muted-foreground"
                dir={textDirection(environments)}
              />
            }
          >
            {environments}
          </SharedTooltipTrigger>
        </TableCell>
      ) : null}
      <TableCell className="text-right">
        <span className="tabular-nums text-muted-foreground">
          {lastActive === null ? (
            gt({ context: "when a project was last used" })`Not recently`
          ) : (
            <RelativeTime timestamp={DateTime.formatIso(DateTime.makeUnsafe(lastActive))} />
          )}
        </span>
      </TableCell>
      <TableCell>
        <span className="me-2 flex items-center justify-end gap-2">
          {canRemove ? (
            <span className="hidden opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100 sm:flex">
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-destructive"
                    aria-label={gt`Remove ${{ name: scopedGroup.displayName }}`}
                    onClick={() =>
                      void removeProjectMembers(members, scopedGroup, group.memberProjects)
                    }
                  />
                }
                label={
                  members.length < group.memberProjects.length
                    ? gt`Remove checkout`
                    : gt`Remove project`
                }
              >
                <Trash2Icon />
              </SharedTooltipTrigger>
            </span>
          ) : null}
          <ChevronRightIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
          />
        </span>
      </TableCell>
    </TableRow>
  );
}
