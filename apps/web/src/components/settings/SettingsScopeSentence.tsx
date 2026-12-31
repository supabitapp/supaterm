import { accessCandidates } from "./useAccessEnvironment";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { EnvironmentScopeMenu, ScopeSentence } from "./ScopeSentence";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { useGT } from "gt-react";
import { useRenderedSettingsPathname } from "./useRenderedSettingsPathname";

export const SETTINGS_DEVICE_ONLY_PATHS: ReadonlySet<string> = new Set([
  "/settings/general",
  "/settings/appearance",
  "/settings/chat",
  "/settings/diffs",
  "/settings/codex-micro",
  "/settings/sidepulse",
  "/settings/fleet",
  "/settings/connections",
  "/settings/access",
  "/settings/about",
  "/settings/open-source-licenses",
]);

export function SettingsScopeSentence() {
  const gt = useGT();
  const scope = useOptionalSettingsScope();
  const pathname = useRenderedSettingsPathname();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  if (scope === null) return null;
  if (pathname === "/settings/access") {
    const candidates = accessCandidates(environments, primaryEnvironmentId);
    if (candidates.length < 2 && scope.search.machine === undefined) return null;
    return (
      <p className="flex min-w-0 flex-wrap items-center gap-1.5 px-3 text-sm text-muted-foreground sm:px-4">
        <span className="shrink-0">{gt`Showing access for`}</span>
        <EnvironmentScopeMenu
          value={{ machine: scope.search.machine }}
          groups={[]}
          environments={candidates}
          onChange={(next) => scope.selectScope({ ...scope.search, machine: next.machine })}
        />
      </p>
    );
  }
  if (SETTINGS_DEVICE_ONLY_PATHS.has(pathname)) return null;
  return (
    <ScopeSentence
      lead={gt`Applying settings for`}
      value={scope.search}
      scope={scope.scope}
      singleEnvironment={scope.singleEnvironment}
      groups={scope.groups}
      environments={environments}
      onChange={scope.selectScope}
    />
  );
}
