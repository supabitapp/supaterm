import { OPTIONAL_NAVIGATION_ENTRIES } from "@supaterm/client-runtime/navigation-entries";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "./useLocalStorage";

const HiddenNavigationEntries = Schema.Array(Schema.Literals(OPTIONAL_NAVIGATION_ENTRIES));
const DEFAULT_HIDDEN_ENTRIES: typeof HiddenNavigationEntries.Type = [];

export function useHiddenNavigationEntries() {
  return useLocalStorage(
    "supaterm:hidden-navigation-entries:v1",
    DEFAULT_HIDDEN_ENTRIES,
    HiddenNavigationEntries,
  );
}
