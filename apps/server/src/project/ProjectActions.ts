/**
 * The actions in effect for a project: the saved ones and those its checkout's `supaterm.json`
 * declares, read again on every call so an edit to the file applies to the next run.
 *
 * @module ProjectActions
 */
import type { Project, ServerSettingsError } from "@supaterm/contracts";
import * as Shared from "@supaterm/shared/projectScripts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerSettings from "../serverSettings.ts";
import * as SupatermProjectFileLoader from "./SupatermProjectFileLoader.ts";

export class ProjectActions extends Context.Service<
  ProjectActions,
  {
    readonly resolve: (
      project: Pick<Project, "id" | "workspaceRoot" | "scripts">,
    ) => Effect.Effect<Shared.ProjectActions, ServerSettingsError>;
  }
>()("supaterm/project/ProjectActions") {}

const make = Effect.gen(function* () {
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const projectFiles = yield* SupatermProjectFileLoader.SupatermProjectFileLoader;

  const resolve: ProjectActions["Service"]["resolve"] = Effect.fn("ProjectActions.resolve")(
    function* (project) {
      const settings = yield* serverSettings.getSettings;
      const projectFile = Option.getOrNull(yield* projectFiles.load(project.workspaceRoot));
      return Shared.resolveProjectActions({
        settings,
        project,
        projectFile,
        policy: serverSettings.managedPolicy,
      });
    },
  );

  return ProjectActions.of({ resolve });
});

export const layer = Layer.effect(ProjectActions, make).pipe(
  Layer.provide(SupatermProjectFileLoader.layer),
);
