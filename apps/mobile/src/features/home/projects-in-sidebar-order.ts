import { useAtomValue } from "@effect/atom-react";
import { sortProjectsByGroupOrder } from "@supaterm/client-runtime/state/project-grouping";

import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import { homeProjectOrderAtom } from "./homeProjectOrder";

export function useProjectsInSidebarOrder<Project extends { id: string; environmentId: string }>(
  projects: readonly Project[],
) {
  const { sidebarProjectGroupingMode } = useMobileProjectGroupingSettings();
  const scopes = useAtomValue(homeProjectOrderAtom(sidebarProjectGroupingMode));
  return sortProjectsByGroupOrder(projects, scopes);
}
