import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import { groupIconFallbacks } from "@supaterm/client-runtime/state/project-grouping";
import { projectSearchPathTerm } from "@supaterm/shared/paletteSearch";
import { MessageSquareIcon } from "@supaterm/icons";
import { Fragment } from "react";

import { textDirection } from "~/textDirection";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import type { Project } from "../types";
import {
  buildCommandPaletteProjectMetadata,
  buildProjectActionItems,
  type CommandPaletteActionItem,
  type CommandPaletteItemPin,
  type CommandPaletteProject,
  ITEM_ICON_CLASS,
  newThreadNoProjectIndex,
} from "./CommandPalette.logic";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";
import { ProjectOfflineLabel } from "./ProjectEnvironmentBadge";
import { ProjectFavicon } from "./ProjectFavicon";
import { MiddleTruncate } from "./ui/middle-truncate";
import { COMMAND_PALETTE_META_ICON_CLASS, CommandPaletteMetaDot } from "./ThreadCommandSubtitle";
import { T, useGT } from "gt-react";

export interface CommandPaletteProjectLocation {
  readonly kind: "local" | "remote";
  readonly label: string;
  readonly machine: EnvironmentMachineKind;
}

export const NEW_THREAD_NO_PROJECT_VALUE = "new-thread-in:no-project";

interface ProjectItemsInput {
  readonly projectGroupByTargetKey: ReadonlyMap<string, SidebarProjectSnapshot>;
  readonly locationByEnvironmentId: ReadonlyMap<EnvironmentId, CommandPaletteProjectLocation>;
  readonly runProject: (project: CommandPaletteProject) => Promise<void>;
  readonly pin?: (project: CommandPaletteProject) => CommandPaletteItemPin | null;
}

/** A grouped project shows a nested checkout's icon when its own has none, as the sidebar does. */
function projectFaviconIcon(input: ProjectItemsInput) {
  return (project: CommandPaletteProject) => (
    <ProjectFavicon
      project={project}
      fallbackProjects={groupIconFallbacks(
        input.projectGroupByTargetKey.get(`${project.environmentId}:${project.id}`)
          ?.memberProjects ?? [],
        project,
      )}
      className={ITEM_ICON_CLASS}
    />
  );
}

/** Projects as root search results; a grouped project matches on every member. */
export function buildProjectSearchItems(
  input: ProjectItemsInput & { readonly projects: ReadonlyArray<CommandPaletteProject> },
) {
  const membersOf = (project: CommandPaletteProject) =>
    input.projectGroupByTargetKey.get(`${project.environmentId}:${project.id}`)?.memberProjects ?? [
      project,
    ];
  return buildProjectActionItems({
    projects: input.projects,
    valuePrefix: "project",
    searchTerms: (project) =>
      buildCommandPaletteProjectMetadata({
        projects: membersOf(project),
        locationByEnvironmentId: input.locationByEnvironmentId,
      }).searchTerms,
    renderDescription: (project) => {
      const members = membersOf(project);
      const metadata = buildCommandPaletteProjectMetadata({
        projects: members,
        locationByEnvironmentId: input.locationByEnvironmentId,
      });
      return members.length > 1 ? (
        <span className="truncate">
          {metadata.environmentLabels.map((label, index) => (
            <Fragment key={label}>
              {index > 0 ? " · " : null}
              <bdi dir={textDirection(label)}>{label}</bdi>
            </Fragment>
          ))}
        </span>
      ) : (
        <ProjectLocationDescription
          location={input.locationByEnvironmentId.get(project.environmentId)}
          workspaceRoot={project.workspaceRoot}
        />
      );
    },
    renderTrailingContent: (project) =>
      input.projectGroupByTargetKey.get(`${project.environmentId}:${project.id}`)?.offline ? (
        <ProjectOfflineLabel />
      ) : null,
    icon: projectFaviconIcon(input),
    runProject: input.runProject,
    ...(input.pin ? { pin: input.pin } : {}),
  });
}

/** Projects to start a thread in or move one to, with the "No project" row in its place. */
export function buildNewThreadInProjectItems(
  input: ProjectItemsInput & {
    readonly searchScope: "group" | "project";
    readonly entries: ReadonlyArray<{
      readonly group: Pick<SidebarProjectSnapshot, "displayName" | "pinned">;
      readonly targetProject: Project;
      readonly isPreferred: boolean;
    }>;
    readonly isScratch: (project: Project) => boolean;
    readonly currentProjectKey: string | null;
    readonly noProject: Pick<CommandPaletteActionItem, "title" | "shortcutCommand" | "run"> | null;
  },
): CommandPaletteActionItem[] {
  const entries = input.entries.map((entry) => ({
    ...entry,
    isScratch: input.isScratch(entry.targetProject),
    pinned: entry.group.pinned,
  }));
  const items = buildProjectActionItems({
    projects: entries
      .filter((entry) => !entry.isScratch)
      .map(({ group, targetProject }) => ({ ...targetProject, displayName: group.displayName })),
    valuePrefix: "new-thread-in",
    searchTerms: (project) => {
      const group =
        input.searchScope === "group"
          ? input.projectGroupByTargetKey.get(`${project.environmentId}:${project.id}`)
          : undefined;
      const location = input.locationByEnvironmentId.get(project.environmentId);
      return [
        ...(group?.memberProjects.flatMap((member) => {
          const pathTerm = projectSearchPathTerm(member.workspaceRoot);
          return pathTerm ? [member.title, pathTerm] : [member.title];
        }) ?? []),
        ...(location ? [location.label] : []),
      ];
    },
    renderDescription: (project) => (
      <ProjectLocationDescription
        location={input.locationByEnvironmentId.get(project.environmentId)}
        workspaceRoot={project.workspaceRoot}
        current={input.currentProjectKey === `${project.environmentId}:${project.id}`}
      />
    ),
    renderTrailingContent: (project) => (project.offline ? <ProjectOfflineLabel /> : null),
    icon: projectFaviconIcon(input),
    runProject: input.runProject,
    ...(input.pin ? { pin: input.pin } : {}),
  });
  if (input.noProject === null) return items;
  return items.toSpliced(newThreadNoProjectIndex(entries), 0, {
    kind: "action",
    value: NEW_THREAD_NO_PROJECT_VALUE,
    searchTerms: ["no project", "without project", "none"],
    icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
    ...input.noProject,
  });
}

function ProjectLocationDescription(props: {
  readonly location: CommandPaletteProjectLocation | undefined;
  readonly workspaceRoot: string;
  readonly current?: boolean;
}) {
  const gt = useGT();
  const location: CommandPaletteProjectLocation = props.location ?? {
    kind: "remote",
    label: gt({ context: "machine location" })`Remote`,
    machine: "server",
  };
  return (
    <span className="flex min-w-0 items-center gap-1">
      {props.current ? (
        <>
          <span className="shrink-0">
            <T context="this project is the current one">Current</T>
          </span>
          <CommandPaletteMetaDot />
        </>
      ) : null}
      <span className="inline-flex min-w-0 max-w-[40%] shrink-0 items-center gap-1">
        {location.kind === "remote" ? (
          <EnvironmentMachineIcon
            aria-hidden
            kind={location.machine}
            className={COMMAND_PALETTE_META_ICON_CLASS}
          />
        ) : null}
        <span className="truncate" dir={textDirection(location.label)}>
          {location.label}
        </span>
      </span>
      <CommandPaletteMetaDot />
      <MiddleTruncate dir="ltr" value={props.workspaceRoot} />
    </span>
  );
}
