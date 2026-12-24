import type { ThreadToolOverrides } from "@supaterm/contracts/agentTools";
import type { ProjectId } from "@supaterm/contracts/baseSchemas";
import { isManagedSettingPath, type ManagedPolicySummary } from "@supaterm/contracts/managedPolicy";
import type { ServerSettings } from "@supaterm/contracts/settings";

import { mergeProjectDisabledSkills } from "./projectSettings.ts";

type EffectiveTools = Pick<ServerSettings, "disabledSkills" | "mcpServers">;

export function isSkillDisabled(disabledSkills: ReadonlyArray<string>, name: string): boolean {
  const lowered = name.toLowerCase();
  return disabledSkills.some((entry) => entry.toLowerCase() === lowered);
}

export function isSupatermMcpServer(
  settings: Pick<ServerSettings, "mcpServers" | "projectSettingsOverrides">,
  name: string,
  projectId: ProjectId | null,
): boolean {
  return (
    Object.hasOwn(settings.mcpServers, name) ||
    (projectId !== null &&
      settings.projectSettingsOverrides[projectId]?.mcpServers?.[name]?.transport !== undefined)
  );
}

export function isAgentMcpServerOff(
  settings: Pick<
    ServerSettings,
    "disabledAgentMcpServers" | "mcpServers" | "projectSettingsOverrides"
  >,
  name: string,
  projectId: ProjectId | null,
): boolean {
  return (
    settings.disabledAgentMcpServers.includes(name) &&
    !isSupatermMcpServer(settings, name, projectId)
  );
}

/** Whether a command server starts with every session. A project's own server has its own choice. */
export function mcpServerStartsEagerly(
  settings: Pick<ServerSettings, "eagerMcpServers" | "projectSettingsOverrides">,
  projectId: ProjectId | null | undefined,
  name: string,
): boolean {
  const own =
    projectId == null
      ? undefined
      : settings.projectSettingsOverrides[projectId]?.mcpServers?.[name];
  return (own?.transport && own.eager) ?? settings.eagerMcpServers.includes(name);
}

function switchesEqual(
  left: Readonly<Record<string, boolean>> | undefined,
  right: Readonly<Record<string, boolean>> | undefined,
): boolean {
  const entries = Object.entries(left ?? {});
  const other = right ?? {};
  return (
    entries.length === Object.keys(other).length &&
    entries.every(([name, on]) => Object.hasOwn(other, name) && other[name] === on)
  );
}

export function threadToolOverridesEqual(
  left: ThreadToolOverrides | undefined,
  right: ThreadToolOverrides | undefined,
): boolean {
  return (
    switchesEqual(left?.mcpServers, right?.mcpServers) && switchesEqual(left?.skills, right?.skills)
  );
}

export function applyThreadToolOverrides<Tools extends EffectiveTools>(
  effective: Tools,
  overrides: ThreadToolOverrides | undefined,
  policy?: Pick<ManagedPolicySummary, "lockedSettings">,
): Tools {
  const servers = overrides?.mcpServers ?? {};
  const skills = overrides?.skills ?? {};
  if (Object.keys(servers).length === 0 && Object.keys(skills).length === 0) return effective;
  const mcpServers = Object.fromEntries(
    Object.entries(effective.mcpServers).map(([name, server]) => [
      name,
      Object.hasOwn(servers, name) && !isManagedSettingPath(policy, `mcpServers.${name}.enabled`)
        ? { ...server, enabled: servers[name]! }
        : server,
    ]),
  ) as Tools["mcpServers"];
  const disabledSkills = isManagedSettingPath(policy, "disabledSkills")
    ? effective.disabledSkills
    : mergeProjectDisabledSkills(
        effective.disabledSkills,
        Object.fromEntries(Object.entries(skills).map(([name, on]) => [name, !on])),
      );
  return { ...effective, mcpServers, disabledSkills };
}
