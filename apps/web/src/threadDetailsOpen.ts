import * as Schema from "effect/Schema";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "./hooks/useLocalStorage";

const THREAD_DETAILS_OPEN_KEY = "supaterm:thread-details-open";

export const useThreadDetailsOpen = () =>
  useLocalStorage(THREAD_DETAILS_OPEN_KEY, true, Schema.Boolean)[0];

export const readThreadDetailsOpen = () =>
  readLocalStorageValue(THREAD_DETAILS_OPEN_KEY, true, Schema.Boolean);

export const setThreadDetailsOpen = (open: boolean) =>
  writeLocalStorageValue(THREAD_DETAILS_OPEN_KEY, open, true, Schema.Boolean);
