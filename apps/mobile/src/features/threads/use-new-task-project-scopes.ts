import { useMessages } from "gt-react-native";

import { useProjects } from "../../state/entities";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import { buildHomeProjectScopes } from "../home/homeThreadList";
import { useProjectsInSidebarOrder } from "../home/projects-in-sidebar-order";

/** The projects a new task can start in, in the order of the thread list. */
export function useNewTaskProjectScopes() {
  const projects = useProjectsInSidebarOrder(useProjects());
  const messages = useMessages();
  const { sidebarProjectGroupingMode } = useMobileProjectGroupingSettings();
  return buildHomeProjectScopes(
    { projects, environmentId: null, projectGroupingMode: sidebarProjectGroupingMode },
    messages,
  );
}
