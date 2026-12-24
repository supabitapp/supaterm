import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import { enterShareSite } from "../shareSite";
import { connectionAtomRuntime } from "./runtime";

describe("connectionAtomRuntime", () => {
  it("connects to no environment on the share site", async () => {
    enterShareSite();
    using socket = vi.spyOn(window, "WebSocket");
    const registry = AtomRegistry.make();
    using _mounted = { [Symbol.dispose]: registry.mount(connectionAtomRuntime) };
    await vi.waitFor(() => {
      const result = registry.get(connectionAtomRuntime);
      expect(AsyncResult.isFailure(result) && String(Cause.squash(result.cause))).toContain(
        "The share site has no environment connection.",
      );
    });
    expect(socket).not.toHaveBeenCalled();
  });
});
