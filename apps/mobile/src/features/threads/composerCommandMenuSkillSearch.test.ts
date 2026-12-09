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
    expect(scoreCommandMenuSkillQuery(browserSkill, "skill")).toBe(0);
    expect(scoreCommandMenuSkillQuery(browserSkill, "skill:brow")).not.toBeNull();
  });

  it("matches decomposed and composed text alike", () => {
    const skill = {
      name: "hangul-review",
      path: "/tmp/hangul-review/SKILL.md",
      enabled: true,
      displayName: "한글 리뷰".normalize("NFD"),
      description: "Café notes",
    };

    expect(scoreCommandMenuSkillQuery(skill, "skill:한글")).not.toBeNull();
    expect(scoreCommandMenuSkillQuery(skill, "café".normalize("NFD"))).not.toBeNull();
  });
});
