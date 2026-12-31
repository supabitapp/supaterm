import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, LayersIcon } from "@supaterm/icons";
import { rankByName } from "@supaterm/shared/searchRanking";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useEnvironments, type EnvironmentPresentation } from "../../state/environments";
import { textDirection } from "../../textDirection";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProjectFavicon } from "../ProjectFavicon";
import { ITEM_ROW_CLASSNAME } from "./itemRows";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import type { SettingsScopeSearch } from "./settingsScope";
import {
  countProjectDisplayNames,
  projectScopeMenuGroups,
  selectProjectAxis,
  settingsScopeEnvironmentAddress,
  settingsScopeEnvironmentLabels,
  settingsScopeProjectMachines,
} from "./settingsScopeAxis";
import { MiddleTruncate } from "../ui/middle-truncate";
import { useGT } from "gt-react";
import { useRenderedSettingsPathname } from "./useRenderedSettingsPathname";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ScopeChoice {
  label: string;
  secondary?: string;
  icon: ReactNode;
  search: SettingsScopeSearch;
  action?: ReactNode;
}

export function SettingsScopeNotice({
  children,
  target,
  targetId,
  eligibleEnvironmentIds,
  renderProjectAction,
  query = "",
  inline = false,
}: {
  children?: string;
  inline?: boolean;
  target: "environment" | "all" | "project" | "checkout";
  targetId?: string;
  eligibleEnvironmentIds?: readonly EnvironmentId[];
  /** A project row's own control, shown on hover, on focus and always on touch. Phones leave it out. */
  renderProjectAction?: (group: SidebarProjectSnapshot) => ReactNode;
  query?: string;
}) {
  const gt = useGT();
  const { selectScope, search, groups } = useSettingsScope();
  const navigate = useNavigate({ from: "/settings" });
  const pathname = useRenderedSettingsPathname();
  const { environments } = useEnvironments();
  const environmentIcon = (environment: EnvironmentPresentation | undefined) =>
    environment ? (
      <EnvironmentMachineIcon
        aria-hidden
        kind={resolveEnvironmentMachineKind(environment.serverConfig)}
        className="size-4 shrink-0 text-muted-foreground"
      />
    ) : null;
  const choiceGroups =
    target === "checkout"
      ? groups.filter((group) => !search.project || group.projectKey === search.project)
      : [null];
  const projectGroups = target === "project" ? projectScopeMenuGroups(groups, search) : [];
  const projectList = inline && target === "project";
  const projectNameCounts =
    target === "project" ? countProjectDisplayNames(projectGroups) : undefined;
  const renderChoices = (group: SidebarProjectSnapshot | null) => {
    const choices: ScopeChoice[] = group
      ? group.memberProjects.map((member) => {
          const environment = environments.find(
            (entry) => entry.environmentId === member.environmentId,
          );
          const { primary, secondary } = environment
            ? settingsScopeEnvironmentLabels(environment, environments)
            : {
                primary: member.environmentLabel ?? gt`Environment`,
                secondary: member.environmentId,
              };
          return {
            label: primary,
            secondary: [secondary, member.workspaceRoot].filter(Boolean).join(" · "),
            icon: environmentIcon(environment),
            search: {
              project: group.projectKey,
              machine: member.environmentId,
              checkout: member.physicalProjectKey,
            },
          };
        })
      : target === "project"
        ? projectGroups.map((group) => ({
            label: group.displayName,
            secondary: [
              ...(group.archived ? [gt({ context: "project state" })`Archived`] : []),
              ...((projectNameCounts?.get(group.displayName) ?? 0) > 1
                ? settingsScopeProjectMachines(group, environments)
                : []),
              group.workspaceRoot,
            ].join(" · "),
            icon: (
              <ProjectFavicon
                project={group}
                className={projectList ? "size-5 shrink-0" : "size-4 shrink-0"}
                defer
              />
            ),
            search: selectProjectAxis(search, group.projectKey),
            action: renderProjectAction?.(group),
          }))
        : target === "environment"
          ? environments
              .filter(
                (entry) =>
                  eligibleEnvironmentIds === undefined ||
                  eligibleEnvironmentIds.includes(entry.environmentId),
              )
              .map((entry) => {
                const { primary, secondary } = settingsScopeEnvironmentLabels(entry, environments);
                return {
                  label: primary,
                  secondary: secondary || settingsScopeEnvironmentAddress(entry),
                  icon: environmentIcon(entry),
                  search: { machine: entry.environmentId },
                };
              })
          : [
              {
                label: gt`Open all environments`,
                icon: <LayersIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />,
                search: {},
              },
            ];
    const matches = rankByName(
      choices,
      query,
      (choice) => choice.label,
      (choice) => choice.secondary ?? "",
    );
    if (matches.length === 0 && query.trim() !== "") {
      return (
        <p role="status" className={cn(ITEM_ROW_CLASSNAME, "text-sm text-muted-foreground")}>
          {gt`No matches found.`}
        </p>
      );
    }
    return matches.map((choice) => {
      const key = JSON.stringify(choice.search);
      const row = (
        <button
          key={key}
          type="button"
          className={cn(
            ITEM_ROW_CLASSNAME,
            "flex w-full min-w-0 cursor-pointer items-center gap-3 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            target === "project" && "[content-visibility:auto]",
            target === "project" &&
              (projectList
                ? "py-2.5 [contain-intrinsic-block-size:auto_56px]"
                : "[contain-intrinsic-block-size:auto_44px]"),
            choice.action && "first:rounded-[inherit] group-hover/choice:bg-accent/50",
          )}
          onClick={() => {
            if (targetId)
              void navigate({
                to: pathname,
                search: () => ({
                  project: undefined,
                  machine: undefined,
                  checkout: undefined,
                  ...choice.search,
                }),
                hash: targetId,
              });
            else selectScope(choice.search);
          }}
        >
          {choice.icon}
          <span
            className={cn("flex min-w-0 flex-1", projectList ? "flex-col" : "items-baseline gap-2")}
          >
            <span
              className="min-w-0 truncate text-sm font-medium"
              dir={textDirection(choice.label)}
            >
              {choice.label}
            </span>
            {choice.secondary ? (
              <SharedTooltipTrigger
                render={<span className="flex min-w-16 flex-1 text-xs text-muted-foreground" />}
                label={choice.secondary}
              >
                <MiddleTruncate dir="ltr" value={choice.secondary} showTitle={false} />
              </SharedTooltipTrigger>
            ) : null}
          </span>
          {choice.action ? <span aria-hidden className="hidden w-6 shrink-0 sm:block" /> : null}
          <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      );
      if (!choice.action) return row;
      return (
        <div key={key} className="group/choice relative first:rounded-t-xl last:rounded-b-xl">
          {row}
          <span className="absolute inset-y-0 end-11 hidden items-center opacity-0 transition-opacity group-focus-within/choice:opacity-100 group-hover/choice:opacity-100 pointer-coarse:opacity-100 sm:flex">
            {choice.action}
          </span>
        </div>
      );
    });
  };
  const notice = (
    <div className="space-y-3">
      {children ? (
        <p role="status" className="text-sm text-muted-foreground">
          {children}
        </p>
      ) : null}
      <div className="space-y-4">
        {choiceGroups.map((group) =>
          group?.displayName ? (
            <SettingsSection key={group.projectKey} title={group.displayName}>
              {renderChoices(group)}
            </SettingsSection>
          ) : (
            <SettingsGroup key={group?.projectKey ?? target}>{renderChoices(group)}</SettingsGroup>
          ),
        )}
      </div>
    </div>
  );
  return inline ? notice : <SettingsPageContainer>{notice}</SettingsPageContainer>;
}
