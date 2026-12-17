import type { EnvironmentId } from "@supaterm/contracts";
import {
  redirect,
  type HistoryState,
  type ParsedLocation,
  type SearchMiddleware,
} from "@tanstack/react-router";

import { validateSettingsScopeSearch, type SettingsScopeSearch } from "./settingsScope";
import { movedSettingsPath, type SettingsSearchItem } from "./settingsSearch";

declare module "@tanstack/react-router" {
  interface HistoryState {
    settingsIndex?: boolean;
    settingsAccessEnvironmentId?: EnvironmentId;
  }
}

const PRIMARY_ACCESS_TARGETS = new Set([
  "public-relay",
  "network-access",
  "tailscale-https",
  "wsl-backend",
  "mcp-url",
]);

export function retainAccessEnvironment({
  settingsAccessEnvironmentId,
}: HistoryState): HistoryState {
  return settingsAccessEnvironmentId ? { settingsAccessEnvironmentId } : {};
}

export function settingsSearchNavigation(item: SettingsSearchItem) {
  const hash = item.targetId ?? item.id;
  return {
    to: item.to,
    hash,
    hashScrollIntoView: false,
    state:
      item.to === "/settings/connections" && !PRIMARY_ACCESS_TARGETS.has(hash)
        ? retainAccessEnvironment
        : {},
  };
}

export function validateSettingsRouteSearch(raw: Record<string, unknown>) {
  const scope = validateSettingsScopeSearch(raw);
  if (
    typeof raw.environmentId === "string" &&
    raw.environmentId.trim().length > 0 &&
    scope.machine === undefined &&
    scope.project === undefined
  ) {
    return { ...scope, machine: raw.environmentId };
  }
  return scope;
}

const SCOPE_KEYS = [
  "project",
  "machine",
  "checkout",
] as const satisfies readonly (keyof SettingsScopeSearch)[];
const TARGET_INPUT_KEYS = [...SCOPE_KEYS, "environmentId"];

export const retainSettingsScope: SearchMiddleware<SettingsScopeSearch> = ({ search, next }) => {
  const result = next(search);
  if (TARGET_INPUT_KEYS.some((key) => Object.hasOwn(result, key))) return result;
  const previousScope = Object.fromEntries(
    SCOPE_KEYS.flatMap((key) => (search[key] !== undefined ? [[key, search[key]]] : [])),
  );
  return { ...previousScope, ...result };
};

export function redirectSettingsEntry({ location }: { location: ParsedLocation }) {
  const pathname = location.pathname.replace(/\/+$/, "");
  if (pathname === "/settings") {
    throw redirect({ to: "/settings/general", replace: true, state: { settingsIndex: true } });
  }
  const moved = movedSettingsPath(pathname, location.hash);
  if (moved) throw redirect({ to: moved, search: true, hash: true, replace: true });
}
