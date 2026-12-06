import { resolveScriptFallbackFace } from "@betteroffice/fonts";
import { expect, it, vi } from "vite-plus/test";
import { loadFace } from "./fonts";

it("falls back to a shipped face for Chinese, Japanese and Korean text and fetches nothing remote", async () => {
  using fetchSpy = vi.spyOn(globalThis, "fetch");
  const bytes = await loadFace(resolveScriptFallbackFace("cjk-jp", false, false)!);
  expect(bytes.byteLength).toBeGreaterThan(0);
  for (const [input] of fetchSpy.mock.calls) {
    expect(new URL(String(input), location.href).origin).toBe(location.origin);
  }
});
