import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationSkillsStatus } from "@supaterm/contracts/orchestrationSkills";
import {
  orchestrationSkillsSwitch,
  orchestrationSkillsView,
  runOrchestrationSkillsAction,
} from "./orchestrationSkills.ts";

const environments = ["local", "remote"].map((label) => ({
  label,
  environmentId: EnvironmentId.make(label),
}));
const installed: OrchestrationSkillsStatus = {
  targets: [
    {
      directory: "/skills",
      providers: ["Claude"],
      skills: [{ name: "supaterm-advisor", state: "installed", managed: true }],
    },
  ],
  unsupportedProviders: [],
};

describe("orchestration skill scope", () => {
  it("installs on every selected environment and preserves successes when another fails", async () => {
    const changed = new Set<EnvironmentId>();
    const results = await runOrchestrationSkillsAction(environments, async (id) => {
      if (id === environments[0]!.environmentId) throw new Error("disconnected");
      changed.add(id);
      return installed;
    });
    expect(changed).toEqual(new Set([environments[1]!.environmentId]));
    expect(results[0]?.status).toBeNull();
    expect(results[1]?.status).toEqual(installed);
    expect(orchestrationSkillsView(results[1]!.status).canUninstall).toBe(true);
  });

  it("limits the operation to the selected subset", async () => {
    const changed = new Set<EnvironmentId>();
    await runOrchestrationSkillsAction(environments.slice(0, 1), async (id) => {
      changed.add(id);
      return installed;
    });
    expect(changed).toEqual(new Set([environments[0]!.environmentId]));
  });

  it("offers install when another folder or link holds a skill name", () => {
    const view = orchestrationSkillsView({
      ...installed,
      targets: [
        {
          ...installed.targets[0]!,
          skills: [{ name: "supaterm-advisor", state: "conflict", managed: false }],
        },
      ],
    });
    expect(view).toEqual({
      canInstall: true,
      canUninstall: false,
      installed: false,
      conflict: true,
    });
  });

  it.each([
    ["on once nothing is left to install", null, false, true, { value: true, disabled: false }],
    ["mixed when only some are installed", null, true, true, { value: null, disabled: false }],
    ["off when none are installed", null, true, false, { value: false, disabled: false }],
    ["held on while installing", "Install", true, false, { value: true, disabled: true }],
    ["held off while uninstalling", "Uninstall", false, true, { value: false, disabled: true }],
  ] as const)("is %s", (_name, pending, canInstall, canUninstall, expected) => {
    expect(
      orchestrationSkillsSwitch({ pending, installed: false, canInstall, canUninstall }),
    ).toEqual(expected);
  });

  it("shows installed skills as on but locked without permission to change them", () => {
    expect(
      orchestrationSkillsSwitch({
        pending: null,
        installed: true,
        canInstall: false,
        canUninstall: false,
      }),
    ).toEqual({ value: true, disabled: true });
  });
});
