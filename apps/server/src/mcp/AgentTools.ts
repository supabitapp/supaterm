import {
  AgentToolsListError,
  type AgentToolsList,
  type AgentToolsListInput,
} from "@supaterm/contracts/agentTools";
import type { ServerSettingsError } from "@supaterm/contracts/settings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { listAgentTools } from "./resolveAgentTools.ts";

export class AgentTools extends Context.Service<
  AgentTools,
  {
    readonly list: (
      input: AgentToolsListInput,
    ) => Effect.Effect<AgentToolsList, AgentToolsListError | ServerSettingsError>;
  }
>()("supaterm/mcp/AgentTools") {}

const make = Effect.gen(function* () {
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const projectService = yield* ProjectService.ProjectService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const list = Effect.fn("AgentTools.list")(function* (input: AgentToolsListInput) {
    const thread =
      input.threadId === undefined
        ? undefined
        : (yield* threadManagement.getThreadRecords(input.threadId, []).pipe(
            Effect.mapError(
              (cause) =>
                new AgentToolsListError({
                  message: `Couldn't read thread ${input.threadId}.`,
                  cause,
                }),
            ),
          )).thread;
    const projectId = thread?.projectId ?? input.projectId ?? null;
    const cwd =
      thread?.worktreePath ??
      (projectId === null
        ? undefined
        : Option.getOrUndefined(
            Option.map(
              yield* projectService
                .getById(projectId)
                .pipe(Effect.orElseSucceed(() => Option.none())),
              (project) => project.workspaceRoot,
            ),
          ));
    if (cwd !== undefined) {
      const scanCwd = yield* projectService.workspaceScanDirectory(cwd);
      yield* Effect.forEach(
        (yield* providerRegistry.getProviders).filter((provider) => provider.enabled),
        (provider) =>
          providerRegistry.refreshWorkspaceSnapshot({
            instanceId: provider.instanceId,
            cwd,
            scanCwd,
          }),
        { concurrency: "unbounded", discard: true },
      );
    }
    return listAgentTools({
      policy: serverSettings.managedPolicy,
      settings: yield* serverSettings.getSettings,
      projectId,
      overrides: thread?.toolOverrides,
      providers: yield* providerRegistry.getProviders,
      cwd,
    });
  });
  return AgentTools.of({ list });
});

export const layer = Layer.effect(AgentTools, make);
