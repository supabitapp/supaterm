import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { use } from "react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { DEFAULT_PR_LIST_CONTROLS, type PullRequestListControls } from "./pullRequestList";
import { squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import type { PullRequestSavedView } from "../../persistence/mobile-preferences";
import { pullRequestSavedViewPreferences, pullRequestViewMatches } from "./pullRequestSavedViews";

export function usePullRequestListControls() {
  const registry = use(RegistryContext);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const saveView = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const saved = AsyncResult.isSuccess(preferences)
    ? preferences.value.pullRequestListFilters
    : undefined;
  const environmentId = saved?.environmentId ?? null;
  const controlsFor = (environment: string | null) =>
    saved?.controls[environment ?? ""] ?? DEFAULT_PR_LIST_CONTROLS;
  const setEnvironmentId = (next: string | null) => {
    void savePreferences({
      transform: (current) => ({
        pullRequestListFilters: {
          controls: current.pullRequestListFilters?.controls ?? {},
          environmentId: next,
        },
      }),
    });
  };
  const setControls = (environment: string | null, controls: PullRequestListControls) => {
    void savePreferences({
      transform: (current) => ({
        pullRequestListFilters: {
          environmentId: current.pullRequestListFilters?.environmentId ?? null,
          controls: withEnvironmentControls(
            current.pullRequestListFilters?.controls,
            environment ?? "",
            controls,
          ),
        },
      }),
    });
  };
  const applyView = async (view: PullRequestSavedView) => {
    const result = await saveView({
      transform: (current) => pullRequestSavedViewPreferences(current, view),
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    const latest = registry.get(mobilePreferencesAtom);
    const filters = AsyncResult.isSuccess(latest) ? latest.value.pullRequestListFilters : undefined;
    const controls = filters?.controls[view.environmentId ?? ""];
    return (
      filters?.environmentId === view.environmentId &&
      controls !== undefined &&
      pullRequestViewMatches(view, {
        environmentId: filters.environmentId,
        controls,
        query: view.query,
      })
    );
  };
  const reset = () => {
    void savePreferences({
      pullRequestListFilters: {
        environmentId: null,
        controls: {},
      },
    });
  };
  return {
    environmentId,
    controlsFor,
    setEnvironmentId,
    setControls,
    reset,
    applyView,
  } as const;
}
function withEnvironmentControls(
  saved: Readonly<Record<string, PullRequestListControls>> | undefined,
  environment: string,
  controls: PullRequestListControls,
): Record<string, PullRequestListControls> {
  return {
    ...saved,
    [environment]: controls,
  };
}
