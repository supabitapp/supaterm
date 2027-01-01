import { liveActivityEnvironmentId } from "@supaterm/client-runtime/state/thread-alert-kinds";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { Platform } from "react-native";
import { environmentCatalog } from "../../connection/catalog";
import { mobilePreferencesAtom } from "../../state/preferences";

/**
 * The machine the iPhone card follows, from the Chats filter. Null shows every machine, and
 * undefined means the filter has not loaded, when cards are neither added nor removed.
 */
export const liveActivityEnvironmentAtom = Atom.make((get): EnvironmentId | null | undefined => {
  if (Platform.OS !== "ios") return null;
  const preferences = get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences)) return undefined;
  return liveActivityEnvironmentId(
    preferences.value.threadListFilters?.environmentId,
    get(environmentCatalog.catalogValueAtom),
  );
});

export const liveActivityShows = (
  filter: EnvironmentId | null | undefined,
  id: EnvironmentId,
): boolean | undefined => (filter === undefined ? undefined : filter === null || filter === id);
