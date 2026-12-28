import { getBuiltInSpriteSheet } from "@pierre/trees";
import { assert, describe, expect, it } from "vite-plus/test";

import { basenameOfPath, resolvePierreIconForEntry, SUPATERM_PIERRE_ICONS } from "./pierre-icons";

const iconEntryName = (entry: string | { readonly name: string }) =>
  typeof entry === "string" ? entry : entry.name;

describe("Pierre file icons", () => {
  it("ships every icon referenced by the extended resolver", () => {
    const sprites = `${getBuiltInSpriteSheet("complete")}${SUPATERM_PIERRE_ICONS.spriteSheet}`;
    const iconNames = new Set(
      [
        ...Object.values(SUPATERM_PIERRE_ICONS.byFileName),
        ...Object.values(SUPATERM_PIERRE_ICONS.byFileExtension),
      ]
        .map(iconEntryName)
        .map((icon) => (typeof icon === "string" ? icon : icon.name)),
    );
    for (const iconName of iconNames) {
      assert.include(sprites, `id="${iconName}"`);
    }
  });

  it.each([
    ["C:\\repo\\.gitignore", "/repo/.gitignore", "file-tree-builtin-git"],
    ["C:\\repo\\package.json", "/repo/package.json", "file-tree-builtin-npm"],
    ["\\\\server\\share\\Dockerfile", "/repo/Dockerfile", "file-tree-builtin-docker"],
    ["src\\config\\.prettierrc.json", "src/config/.prettierrc.json", "file-tree-builtin-prettier"],
  ])(
    "resolves Windows path %s to the same icon as POSIX path %s",
    (windowsPath, posixPath, expectedIcon) => {
      expect(resolvePierreIconForEntry(windowsPath, "file")).toEqual(
        resolvePierreIconForEntry(posixPath, "file"),
      );
      expect(resolvePierreIconForEntry(windowsPath, "file")?.name).toBe(expectedIcon);
    },
  );

  it("preserves literal backslashes in POSIX paths", () => {
    expect(basenameOfPath("src/a\\package.json")).toBe("a\\package.json");
    expect(resolvePierreIconForEntry("/tmp/dir/a\\package.json", "file")?.name).toBe(
      "file-tree-builtin-json",
    );
  });
});
