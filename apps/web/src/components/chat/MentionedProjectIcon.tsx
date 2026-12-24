import type { EnvironmentProject } from "@supaterm/client-runtime/state/models";
import { selectProjectGroupingSettings } from "@supaterm/client-runtime/state/project-grouping";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ReactNode } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useProjectAtPath, useProjectIconFallbacks } from "~/state/projects";
import { ProjectFavicon } from "../ProjectFavicon";

export function MentionedProjectIcon(props: { project: EnvironmentProject; className: string }) {
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const fallbackProjects = useProjectIconFallbacks(props.project, groupingSettings);
  return (
    <ProjectFavicon
      project={props.project}
      fallbackProjects={fallbackProjects}
      className={props.className}
    />
  );
}

export function ProjectPathIcon(props: {
  path: string;
  environmentId: EnvironmentId | null | undefined;
  cwd: string | undefined;
  fallback: ReactNode;
}) {
  const project = useProjectAtPath(props.environmentId, props.path, props.cwd);
  return project ? (
    <MentionedProjectIcon project={project} className="size-[1.17em] self-center" />
  ) : (
    props.fallback
  );
}
