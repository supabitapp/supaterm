import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationSkillsStatus } from "@supaterm/contracts/orchestrationSkills";
import { msg } from "gt-i18n";

export const ORCHESTRATION_SKILLS_DOCS_URL =
  "https://supaterm.com/docs/subagents#committee-and-advisor";

export const orchestrationSkillsDescription = (commitee: string, advisor: string) =>
  msg`Use ${{ commitee }} to get a plan from two agents, or ${{ advisor }} for a second opinion from one.`;

export interface OrchestrationSkillsEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

/** Every selected environment settles independently; one failure cannot hide the others. */
export async function runOrchestrationSkillsAction(
  environments: readonly OrchestrationSkillsEnvironment[],
  execute: (environmentId: EnvironmentId) => Promise<OrchestrationSkillsStatus | null>,
) {
  return Promise.all(
    environments.map(async (environment) => {
      try {
        return { ...environment, status: await execute(environment.environmentId) };
      } catch {
        return { ...environment, status: null };
      }
    }),
  );
}

export function orchestrationSkillsView(status: OrchestrationSkillsStatus | null) {
  const skills = status?.targets.flatMap((target) => target.skills) ?? [];
  return {
    canInstall: skills.some((skill) => skill.state !== "installed"),
    canUninstall: skills.some((skill) => skill.managed && skill.state !== "conflict"),
    installed: skills.length > 0 && skills.every((skill) => skill.state === "installed"),
    conflict: skills.some((skill) => skill.state === "conflict"),
  };
}

/** `null` is mixed: some skills can still be added while others can be removed. */
export function orchestrationSkillsSwitch(skills: {
  readonly pending: "Status" | "Install" | "Uninstall" | null;
  readonly installed: boolean;
  readonly canInstall: boolean;
  readonly canUninstall: boolean;
}): { readonly value: boolean | null; readonly disabled: boolean } {
  const disabled = skills.pending !== null || !(skills.canInstall || skills.canUninstall);
  if (skills.pending === "Install") return { value: true, disabled };
  if (skills.pending === "Uninstall") return { value: false, disabled };
  if (skills.canInstall && skills.canUninstall) return { value: null, disabled };
  return { value: skills.installed || skills.canUninstall, disabled };
}
