import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";
import {
  ChevronRightIcon,
  DownloadIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  LayersIcon,
  Trash2Icon,
} from "@supaterm/icons";

import { openCommandPalette } from "../../commandPaletteBus";
import { useRemoveProjectMembers } from "../../hooks/useRemoveProjectMembers";
import { useEnvironmentsWithScope } from "../../state/session";
import { PageEmptyState } from "../PageEmptyState";
import { Button } from "../ui/button";
import { SearchField } from "../ui/search-field";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ProjectActionsSettings } from "./ProjectActionsSettings";
import { ProjectSettingsPanel } from "./ProjectSettingsPanel";
import { scopeProjectSettingsGroup } from "./ProjectSettingsPanel.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import {
  ALL_ENVIRONMENTS_VALUE,
  projectScopeMenuGroups,
  SCOPE_SEARCH_THRESHOLD,
  selectEnvironmentAxis,
} from "./settingsScopeAxis";
import { textDirection } from "~/textDirection";

export function ProjectsSettings() {
  const gt = useGT();
  const { search: value, scope, selectScope, groups } = useSettingsScope();
  const unavailable =
    scope.kind === "unavailable" ? (
      <SettingsPageContainer>
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-muted-foreground">{scope.message}</p>
          {value.machine || value.checkout ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => selectScope(selectEnvironmentAxis(value, ALL_ENVIRONMENTS_VALUE))}
            >
              <LayersIcon />
              <T>Show all environments</T>
            </Button>
          ) : null}
        </div>
        <ImportProjectsLink />
      </SettingsPageContainer>
    ) : null;
  // Keep the panel mounted so it can follow members when regrouping changes the project key.
  const projectScope =
    scope.kind === "project" ||
    scope.kind === "checkout" ||
    (scope.kind === "unavailable" &&
      (scope.reason === "project-missing" || scope.reason === "checkout-missing"));
  const addProject = (
    <Button size="sm" variant="outline" onClick={() => openCommandPalette({ open: "add-project" })}>
      <FolderPlusIcon />
      <T>Add project</T>
    </Button>
  );
  const description = gt`Choose a project to manage its name, icon, checkouts and actions.`;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {value.project && projectScope ? (
        <ProjectSettingsPanel
          projectKey={value.project}
          environmentId={value.machine ? EnvironmentId.make(value.machine) : null}
          checkoutKey={value.checkout ?? null}
          unavailable={unavailable}
        />
      ) : unavailable ? (
        unavailable
      ) : (
        <SettingsPageContainer>
          {projectScopeMenuGroups(groups, value).length > 0 ? (
            <SettingsSection
              title={gt`Your projects`}
              description={description}
              headerAction={addProject}
              variant="plain"
            >
              <ProjectList />
              <ImportProjectsLink />
            </SettingsSection>
          ) : (
            <PageEmptyState
              icon={<FolderOpenIcon />}
              title={gt`Choose a project`}
              description={description}
            >
              <div className="flex flex-col items-center gap-2">
                {addProject}
                <ImportProjectsLink />
              </div>
            </PageEmptyState>
          )}
          <ProjectActionsSettings />
        </SettingsPageContainer>
      )}
    </div>
  );
}

function ProjectList() {
  const gt = useGT();
  const { search, groups } = useSettingsScope();
  const [query, setQuery] = useState("");
  const searchable =
    query !== "" || projectScopeMenuGroups(groups, search).length > SCOPE_SEARCH_THRESHOLD;
  const removeProjectMembers = useRemoveProjectMembers();
  const editableIds = useEnvironmentsWithScope(
    groups.flatMap((group) => group.memberProjects),
    AuthOrchestrationOperateScope,
  );
  return (
    <div className="space-y-2">
      {searchable ? (
        <SearchField label={gt`Search projects`} value={query} onValueChange={setQuery} />
      ) : null}
      <SettingsScopeNotice
        inline
        target="project"
        query={query}
        renderProjectAction={(group) => {
          const members = group.memberProjects.filter(
            (member) => search.machine === undefined || member.environmentId === search.machine,
          );
          if (!members.every((member) => editableIds.has(member.environmentId))) return null;
          const scopedGroup = scopeProjectSettingsGroup(group, members);
          return (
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
          );
        }}
      />
    </div>
  );
}

function ImportProjectsLink() {
  const gt = useGT();
  const { environment } = useSettingsScope();
  if (!environment) return null;
  return (
    <Link
      to="/welcome"
      hash={`projects:${environment.environmentId}`}
      className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-start hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4"
    >
      <DownloadIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 wrap-anywhere">
        <span className="text-sm font-medium">{gt`Import projects and their threads`}</span>
        <span className="text-xs text-muted-foreground" dir={textDirection(environment.label)}>
          {environment.label}
        </span>
      </span>
      <ChevronRightIcon
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
      />
    </Link>
  );
}
