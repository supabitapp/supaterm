import * as Schema from "effect/Schema";
import { Tool } from "effect/ai";
import { advertisedJsonSchema } from "../../apps/server/src/mcp/advertisedJsonSchema.ts";
import { buildCodexAdditionalContext } from "../../apps/server/src/provider/CodexDeveloperInstructions.ts";
import { AttachmentToolkit } from "../../apps/server/src/mcp/toolkits/attachment/tools.ts";
import { DeviceToolkit } from "../../apps/server/src/mcp/toolkits/device/tools.ts";
import { EnvironmentToolkit } from "../../apps/server/src/mcp/toolkits/environment/tools.ts";
import { HtmlToolkit } from "../../apps/server/src/mcp/toolkits/html/tools.ts";
import { IssuesToolkit } from "../../apps/server/src/mcp/toolkits/issues/tools.ts";
import { MessageToolkit } from "../../apps/server/src/mcp/toolkits/message/tools.ts";
import { OrchestratorToolkit } from "../../apps/server/src/mcp/toolkits/orchestrator/tools.ts";
import { PreviewToolkit } from "../../apps/server/src/mcp/toolkits/preview/tools.ts";
import { PreviewControlsToolkit } from "../../apps/server/src/mcp/toolkits/previewControls/tools.ts";
import { ProjectToolkit } from "../../apps/server/src/mcp/toolkits/project/tools.ts";
import { PullRequestsToolkit } from "../../apps/server/src/mcp/toolkits/pullRequests/tools.ts";
import { HomeWidgetToolkit } from "../../apps/server/src/mcp/toolkits/homeWidgets/tools.ts";
import { ThemeToolkit } from "../../apps/server/src/mcp/toolkits/theme/tools.ts";
import { ThreadToolkit } from "../../apps/server/src/mcp/toolkits/thread/tools.ts";
import { WorktreeToolkit } from "../../apps/server/src/mcp/toolkits/worktree/tools.ts";

const tools: ReadonlyArray<Tool.Any> = [
  AttachmentToolkit,
  DeviceToolkit,
  EnvironmentToolkit,
  HtmlToolkit,
  IssuesToolkit,
  MessageToolkit,
  OrchestratorToolkit,
  PreviewToolkit,
  PreviewControlsToolkit,
  ProjectToolkit,
  PullRequestsToolkit,
  HomeWidgetToolkit,
  ThemeToolkit,
  ThreadToolkit,
  WorktreeToolkit,
].flatMap((toolkit): ReadonlyArray<Tool.Any> => Object.values(toolkit.tools));

const native = [
  Tool.make("exec_command", {
    description: "Run a shell command.",
    parameters: Schema.Struct({ cmd: Schema.String }),
  }),
  Tool.make("request_user_input", {
    description: "Ask the user to choose an option in a question card.",
    parameters: Schema.Struct({ question: Schema.String, options: Schema.Array(Schema.String) }),
  }),
  Tool.make("spawn_agent", {
    description: "Start a native subagent.",
    parameters: Schema.Struct({ message: Schema.String, model: Schema.optional(Schema.String) }),
  }),
  Tool.make("wait_agent", {
    description: "Wait for a native subagent.",
    parameters: Schema.Struct({ id: Schema.String }),
  }),
];

const available = [...tools, ...native];
export const definitions = available.map((tool) => ({
  type: "function",
  function: {
    name: tool.name,
    description: Tool.getDescription(tool) ?? "",
    parameters: advertisedJsonSchema(tool),
  },
}));

export const decoders = new Map(
  available.map((tool) => [
    tool.name,
    Schema.decodeUnknownOption(
      Schema.toCodecJson(tool.parametersSchema as Schema.Codec<unknown, unknown>),
      { onExcessProperty: "error" },
    ),
  ]),
);

export const context = (model: string) =>
  Object.values(
    buildCodexAdditionalContext({ model }, { device: true, browser: true, nativeSubagents: true }),
  )
    .map((entry) => entry.value)
    .join("\n\n");
