import { describe, expect, it } from "vite-plus/test";

import { scoreCommandMenuSkillQuery } from "./composerCommandMenuSkillSearch";

const browserSkill = {
  name: "browser",
  path: "/skills/browser/SKILL.md",
  enabled: true,
  shortDescription: "Open and control the in-app browser",
};

describe("scoreCommandMenuSkillQuery", () => {
  it("matches the rendered skill prefix", () => {
    expect(scoreCommandMenuSkillQuery(browserSkill, "skill")).not.toBeNull();
    expect(scoreCommandMenuSkillQuery(browserSkill, "skill:brow")).not.toBeNull();
  });
});
