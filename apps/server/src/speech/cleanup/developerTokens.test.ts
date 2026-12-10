// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.

import { describe, expect, it } from "vite-plus/test";
import { normalizeDeveloperTokens } from "./developerTokens.ts";

describe("normalizeDeveloperTokens", () => {
  it.each([
    ["v two dot one", "v2.1"],
    ["v2 dot 1", "v2.1"],
    ["version 2 dot 1", "version 2.1"],
    ["Version two dot one.", "Version 2.1."],
    ["v 1 dot 2 dot 3", "v1.2.3"],
    ["Ship (V twenty four dot zero dot one), please.", "Ship (V24.0.1), please."],
    ["main dot rs", "main.rs"],
    ["index dot tsx", "index.tsx"],
    ["package dot json", "package.json"],
    ["cargo dot toml", "cargo.toml"],
    ["Cargo dot lock", "Cargo.lock"],
    ["readme dot md", "readme.md"],
    [
      "Edit `src/rune_hud dot wgsl`, model dot gguf, and types dot d dot ts.",
      "Edit `src/rune_hud.wgsl`, model.gguf, and types.d.ts.",
    ],
    ["Check vocabulary dot h and vocabulary dot cpp.", "Check vocabulary.h and vocabulary.cpp."],
    ...[
      "put a dot on it",
      "connect the dots",
      "go to work",
      "at dot com",
      "send it to user at dot com",
      "hit the dot go button",
      "see a red dot c on the chart",
      "section two dot one of the doc",
      "version two of the roadmap",
      "v two dot com",
      "notes dot in the folder",
      "look dot at that",
      "file dot to send",
    ].map((line) => [line, line]),
  ])("normalizes %j", (heard, written) => {
    expect(normalizeDeveloperTokens(heard)).toBe(written);
  });
});
