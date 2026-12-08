import { createContext, useContext, useLayoutEffect } from "react";

export const WorkspaceTabBarSuppressionContext = createContext<(() => () => void) | undefined>(
  undefined,
);

export function useSuppressWorkspaceTabBar(suppressed: boolean) {
  const acquire = useContext(WorkspaceTabBarSuppressionContext);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- holds a lease on the system tab bar while a bottom toolbar takes its place, as Mail and Photos do while selecting
  useLayoutEffect(() => {
    if (!suppressed || !acquire) return;
    return acquire();
  }, [suppressed, acquire]);
}
