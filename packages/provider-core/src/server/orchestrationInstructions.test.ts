import { assert, describe, it } from "@effect/vitest";

import {
  SUPATERM_DEVICE_TOOL_INSTRUCTIONS,
  SUPATERM_ORCHESTRATION_INSTRUCTIONS,
  supatermAcpPromptWithInstructions,
  supatermOrchestrationPrompt,
  supatermOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("Supaterm device instructions", () => {
  it("reach OpenCode and Cursor only when the session holds device access", () => {
    assert.include(
      supatermOrchestrationSystemPrompt(true, true),
      SUPATERM_DEVICE_TOOL_INSTRUCTIONS,
    );
    assert.notInclude(supatermOrchestrationSystemPrompt(true, false), "## Supaterm devices");
    assert.isUndefined(supatermOrchestrationSystemPrompt(false, true));

    const firstRun = (hasDeviceTools: boolean) =>
      supatermOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasSupatermMcp: true,
        hasDeviceTools,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
      });
    assert.include(firstRun(true), SUPATERM_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(firstRun(false), "## Supaterm devices");

    const laterRun = (deviceInstructionsDelivered: boolean) =>
      supatermOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasSupatermMcp: true,
        hasDeviceTools: true,
        orchestrationDelivered: true,
        deviceInstructionsDelivered,
      });
    assert.include(laterRun(false), SUPATERM_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(laterRun(false), SUPATERM_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(laterRun(true), "Check the login screen.");

    // A provider's own guidance reaches a conversation that already had the rest.
    const providerRun = (providerInstructionsDelivered: boolean) =>
      supatermOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasSupatermMcp: true,
        hasDeviceTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), SUPATERM_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasSupatermMcp: true,
      hasDeviceTools: false,
    } as const;
    const withDevices = supatermAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, SUPATERM_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      supatermAcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(
      supatermAcpPromptWithInstructions({ prompt: "Hi.", state }),
      "## Supaterm devices",
    );
    const withProxy = supatermAcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(supatermAcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });
});
