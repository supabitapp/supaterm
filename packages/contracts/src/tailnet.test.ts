import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { TailnetControlUrl } from "./tailnet.ts";

const isControlUrl = Schema.is(TailnetControlUrl);

describe("TailnetControlUrl", () => {
  it.each([
    ["", true],
    ["https://headscale.example.com", true],
    ["http://10.0.0.2:8080", true],
    ["https://admin:secret@headscale.example.com", false],
    ["ftp://headscale.example.com", false],
    ["headscale.example.com", false],
  ])("accepts %j: %s", (url, valid) => {
    expect(isControlUrl(url)).toBe(valid);
  });
});
