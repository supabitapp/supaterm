import { OrchestratorMcpFailure } from "@supaterm/contracts/orchestratorMcp";
import { EnvironmentThemeFile, EnvironmentThemeId } from "@supaterm/contracts/server";
import { DefaultThemePreference } from "@supaterm/contracts/settings";
import { ThemeTerminal } from "@supaterm/contracts/terminalPalette";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as EnvironmentTheme from "../../../environmentTheme.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

const Appearance = Schema.Literals(["light", "dark", "system"]);
const SidebarRowLayout = Schema.Record(Schema.String, Schema.Array(Schema.String));

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    EnvironmentTheme.EnvironmentThemeService,
    ThreadCommandExecutor.ThreadCommandExecutor,
  ],
};

const ThemeReadTool = Tool.make("supaterm_theme_read", {
  ...shared,
  description:
    "Read Supaterm's own themes, sidebar row layout, and the guide to change them: color roles, CSS selectors, row items. Call before `supaterm_theme_set`.",
  parameters: Schema.Struct({
    themeId: Schema.optionalKey(
      EnvironmentThemeId.annotate({ description: "Also return this published theme's file." }),
    ),
  }),
  success: Schema.Struct({
    current: DefaultThemePreference,
    sidebarRowLayout: SidebarRowLayout,
    builtIn: Schema.Array(Schema.String),
    published: Schema.Array(
      Schema.Struct({
        id: EnvironmentThemeId,
        name: Schema.String,
        hasCss: Schema.Boolean,
        hasBackground: Schema.Boolean,
      }),
    ),
    theme: Schema.optionalKey(EnvironmentThemeFile),
    themesDir: Schema.String,
    guide: Schema.String,
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ThemeInput = EnvironmentThemeFile.mapFields((fields) => ({
  ...fields,
  terminal: Schema.optional(
    Schema.Record(Schema.String, Schema.Unknown).pipe(
      Schema.decodeTo(ThemeTerminal, SchemaTransformation.passthrough({ strict: false })),
    ),
  ),
}));

const ThemeSetTool = Tool.make("supaterm_theme_set", {
  ...shared,
  description:
    "Restyle Supaterm itself only on request. Switch this server's web app and local desktop to `themeId` (built-in or published). Supply `theme` to publish or replace it. `appearance` sets light, dark or system mode. `sidebarRowLayout` arranges sidebar and mobile thread rows. See `supaterm_theme_read` for layout and terminal colors. Live full-access caller thread only.",
  parameters: Schema.Struct({
    themeId: Schema.optionalKey(EnvironmentThemeId),
    theme: Schema.optionalKey(ThemeInput),
    appearance: Schema.optionalKey(Appearance),
    sidebarRowLayout: Schema.optionalKey(SidebarRowLayout),
  }),
  success: Schema.Struct({
    themeId: Schema.optionalKey(EnvironmentThemeId),
    appearance: Schema.optionalKey(Appearance),
    published: Schema.Boolean,
  }),
}).annotate(Tool.Destructive, true);

export const ThemeToolkit = Toolkit.make(ThemeReadTool, ThemeSetTool);
