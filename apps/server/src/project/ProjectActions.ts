/**
 * The actions in effect for a project: the saved ones and those its checkout's `supaterm.json`
 * declares, read again on every call so an edit to the file applies to the next run.
 *
 * @module ProjectActions
 */
import type { Project, ProjectScript } from "@supaterm/contracts/project";
import type { ServerSettingsError } from "@supaterm/contracts/settings";
import type {
  ProjectScriptApproval,
  ProjectScriptTrigger,
  TaskFolderError,
} from "@supaterm/contracts/workspaceFolders";
import * as Shared from "@supaterm/shared/projectScripts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerSettings from "../serverSettings.ts";
import * as LayoutCommandApprovals from "../workspace/LayoutCommandApprovals.ts";
import * as SupatermProjectFileLoader from "./SupatermProjectFileLoader.ts";

type ActionProject = Pick<Project, "id" | "workspaceRoot" | "scripts">;

export class ProjectActions extends Context.Service<
  ProjectActions,
  {
    readonly resolve: (
      project: ActionProject,
    ) => Effect.Effect<Shared.ProjectActions, ServerSettingsError>;
    /**
     * The script the host runs by itself on `trigger`. One the file declares may run only as
     * `approved`; a saved one was chosen by whoever saved it.
     */
    readonly automatic: (
      project: ActionProject,
      trigger: ProjectScriptTrigger,
    ) => Effect.Effect<
      { readonly script: ProjectScript; readonly approved: boolean } | null,
      ServerSettingsError | TaskFolderError
    >;
    /** The file's scripts that run by themselves, each with whether a person approved its text. */
    readonly approvals: (
      project: ActionProject,
    ) => Effect.Effect<ReadonlyArray<ProjectScriptApproval>, ServerSettingsError | TaskFolderError>;
  }
>()("supaterm/project/ProjectActions") {}

const make = Effect.gen(function* () {
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const projectFiles = yield* SupatermProjectFileLoader.SupatermProjectFileLoader;
  const approvals = yield* LayoutCommandApprovals.LayoutCommandApprovals;

  const resolve: ProjectActions["Service"]["resolve"] = Effect.fn("ProjectActions.resolve")(
    function* (project) {
      const settings = yield* serverSettings.getSettings;
      const projectFile = Option.getOrNull(
        yield* projectFiles
          .load(project.workspaceRoot)
          .pipe(Effect.orElseSucceed(() => Option.none())),
      );
      return Shared.resolveProjectActions({
        settings,
        project,
        projectFile,
        policy: serverSettings.managedPolicy,
      });
    },
  );

  const automatic: ProjectActions["Service"]["automatic"] = Effect.fn("ProjectActions.automatic")(
    function* (project, trigger) {
      const { saved, scripts } = yield* resolve(project);
      const script = Shared.automaticProjectScript(scripts, trigger);
      if (script === null) return null;
      const approved =
        saved.includes(script) ||
        (yield* approvals.isApproved({
          projectId: project.id,
          kind: trigger,
          command: script.command,
        }));
      return { script, approved };
    },
  );

  const listApprovals: ProjectActions["Service"]["approvals"] = Effect.fn(
    "ProjectActions.approvals",
  )(function* (project) {
    const { saved, scripts } = yield* resolve(project);
    const declared = (["setup", "done"] as const).flatMap((kind) => {
      const script = Shared.automaticProjectScript(scripts, kind);
      return script === null || saved.includes(script) ? [] : [{ kind, script }];
    });
    return yield* Effect.forEach(declared, ({ kind, script: { name, command } }) =>
      approvals
        .describe({ projectId: project.id, kind, command })
        .pipe(Effect.map((status) => ({ kind, name, command, ...status }))),
    );
  });

  return ProjectActions.of({ resolve, automatic, approvals: listApprovals });
});

export const layer = Layer.effect(ProjectActions, make).pipe(
  Layer.provide(Layer.merge(SupatermProjectFileLoader.layer, LayoutCommandApprovals.layer)),
);
