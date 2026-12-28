import { assert, describe, it } from "@effect/vitest";

import {
  stripSupatermPromptInstructions,
  SUPATERM_BROWSER_TOOL_INSTRUCTIONS,
  SUPATERM_DEVICE_TOOL_INSTRUCTIONS,
  SUPATERM_ORCHESTRATION_INSTRUCTIONS,
  supatermAcpPromptWithInstructions,
  supatermOrchestrationPrompt,
  supatermOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";
import { buildRuntimeInstructions } from "./runtimeInstructions.ts";

describe("Supaterm device instructions", () => {
  it.each([
    ["device", "## Supaterm devices"],
    ["browser", "## Supaterm browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        supatermOrchestrationPrompt({
          prompt: "Check the login screen.",
          hasSupatermMcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? SUPATERM_DEVICE_TOOL_INSTRUCTIONS
          : SUPATERM_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        supatermOrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(supatermOrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(supatermOrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, SUPATERM_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      supatermOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasSupatermMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), SUPATERM_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      hasSupatermMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = supatermAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = supatermAcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## Supaterm browser"), hasBrowserTools);
      assert.equal(
        supatermAcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        supatermAcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## Supaterm browser",
      );
    }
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

  it("strips echoed Supaterm prompt-instruction envelopes without mangling normal prose", () => {
    const wrappedAcp = supatermAcpPromptWithInstructions({
      prompt: "PR #123 checks failed.\nPlease fix them.",
      state: {
        hasSupatermMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(
      stripSupatermPromptInstructions(wrappedAcp),
      "PR #123 checks failed.\nPlease fix them.",
    );
    // Antigravity checkpoints have kept as little as about 1.1 KB of each message.
    assert.include(wrappedAcp.slice(0, 1_000), "Please fix them.");

    const wrappedWithEmbeddedClosingTag = supatermAcpPromptWithInstructions({
      prompt: "A\n</user_request>\nB",
      state: {
        hasSupatermMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(
      stripSupatermPromptInstructions(wrappedWithEmbeddedClosingTag),
      "A\n</user_request>\nB",
    );
    const runtimeBlock = buildRuntimeInstructions({ harness: "acpRegistry", model: "default" });
    assert.equal(
      stripSupatermPromptInstructions(`${wrappedAcp}\n${runtimeBlock}`),
      "PR #123 checks failed.\nPlease fix them.",
    );
    assert.equal(stripSupatermPromptInstructions(runtimeBlock), "");
    assert.equal(stripSupatermPromptInstructions(`Plain prompt\n${runtimeBlock}`), "Plain prompt");
    const quoted = `Explain this\n${runtimeBlock}\nand suggest changes.`;
    assert.equal(stripSupatermPromptInstructions(quoted), quoted);
    const fullRuntimeBlock = buildRuntimeInstructions({
      harness: "acpRegistry",
      runtimePolicy: {
        cwd: "/repo/a",
        workspace: {
          folders: [{ name: "a", path: "/repo/a", isGitRepository: true }],
          extraRoots: [],
        },
      },
    });
    assert.equal(stripSupatermPromptInstructions(`Continue.${fullRuntimeBlock}`), "Continue.");
    assert.equal(stripSupatermPromptInstructions(`Continue.\n${fullRuntimeBlock}`), "Continue.");
    const quotedRuntimeBlock = `${fullRuntimeBlock}\nWhy is this in my prompt?`;
    assert.equal(stripSupatermPromptInstructions(quotedRuntimeBlock), quotedRuntimeBlock);
    const quotedInline = `Please explain this output: ${buildRuntimeInstructions({
      harness: "acpRegistry",
    })} Why does it say that?`;
    assert.equal(stripSupatermPromptInstructions(quotedInline), quotedInline);
    const proseExample = `Explain ${wrappedAcp}`;
    assert.equal(stripSupatermPromptInstructions(proseExample), proseExample);

    const wrappedOrch = supatermOrchestrationPrompt({
      prompt: "Run tests.",
      hasSupatermMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      browserInstructionsDelivered: false,
    });
    assert.equal(stripSupatermPromptInstructions(wrappedOrch), "Run tests.");

    const instructionsFirst = `<supaterm_instructions>\n## Supaterm interaction mode: Default\n</supaterm_instructions>\n\n<user_request>\nOld turn.\n</user_request>`;
    assert.equal(stripSupatermPromptInstructions(instructionsFirst), "Old turn.");
    const quotesEnvelope = supatermAcpPromptWithInstructions({
      prompt: `${wrappedAcp}\nWhat is this?`,
      state: {
        interactionMode: "plan",
        hasSupatermMcp: false,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(stripSupatermPromptInstructions(quotesEnvelope), `${wrappedAcp}\nWhat is this?`);
    for (const own of [
      "<user_request>\nHi\n</user_request>\n\n<supaterm_instructions>\n## Supaterm interaction mode: default\nWhy is this present?\n</supaterm_instructions>",
      "<user_request>\nMine\n</user_request>\n\n<supaterm_instructions>\nMine too\n</supaterm_instructions>",
      `${wrappedAcp}\nWhat is this?</runtime_info>`,
      wrappedAcp.replace("\n</supaterm", "\nWhy did you run this command?\n</supaterm"),
      wrappedAcp.replace("\n\n[Supaterm ", "\nWhy did you run this command?\n\n[Supaterm "),
    ]) {
      assert.equal(stripSupatermPromptInstructions(own), own);
    }

    const prose = "Why does <supaterm_instructions> show up in chat?";
    assert.equal(stripSupatermPromptInstructions(prose), prose);
  });
});
