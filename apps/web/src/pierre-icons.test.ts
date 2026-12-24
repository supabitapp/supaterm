import { getBuiltInSpriteSheet } from "@pierre/trees";
import { assert, describe, it } from "vite-plus/test";

import { SUPATERM_PIERRE_ICONS } from "./pierre-icons";

describe("Pierre file icons", () => {
  it("ships every icon referenced by the extended resolver", () => {
    const sprites = `${getBuiltInSpriteSheet("complete")}${SUPATERM_PIERRE_ICONS.spriteSheet}`;
    const iconNames = new Set(
      [
        ...Object.values(SUPATERM_PIERRE_ICONS.byFileName),
        ...Object.values(SUPATERM_PIERRE_ICONS.byFileExtension),
      ].map((icon) => (typeof icon === "string" ? icon : icon.name)),
    );
    for (const iconName of iconNames) {
      assert.include(sprites, `id="${iconName}"`);
    }
  });
});
