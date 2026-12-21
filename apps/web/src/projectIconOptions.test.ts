import { describe, expect, it } from "vite-plus/test";
import { filterProjectIcons, firstEmoji, isValidProjectMonogram } from "./projectIconOptions";

const names = (query: string) => filterProjectIcons(query).map((icon) => icon.name);

describe("projectIconOptions", () => {
  it("matches icons by name and by what they depict", () => {
    expect(names("git branch")).toContain("git-branch");
    expect(names("console")).toContain("terminal");
    expect(names("not-an-icon")).toEqual([]);
  });

  it("shows the exact icon name first", () => {
    const matches = names(" User ");
    expect(matches[0]).toBe("user");
    expect(new Set(matches).size).toBe(matches.length);
  });

  it("extracts one complete emoji grapheme", () => {
    expect(firstEmoji("  👩🏽‍💻 hello")).toBe("👩🏽‍💻");
    expect(firstEmoji("🇺🇸 project")).toBe("🇺🇸");
    expect(firstEmoji("1️⃣ project")).toBe("1️⃣");
    expect(firstEmoji("plain text")).toBeNull();
  });

  it("allows monograms of at most two characters", () => {
    for (const [text, valid] of [
      ["T", true],
      ["UI", true],
      ["E\u0301E\u0301", true],
      ["\u1A20\u1A60\u1A20A", true],
      ["\u1A20\u1A60\u1A20AB", false],
      ["ABC", false],
    ] as const) {
      expect(isValidProjectMonogram(text), text).toBe(valid);
    }
  });
});
