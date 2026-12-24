import type { ProjectReadFileResult, ProjectScript } from "@supaterm/contracts/project";
import type { SupatermProjectFile } from "@supaterm/contracts/supatermProjectFile";
import type { ProjectActions } from "@supaterm/shared/projectScripts";
import { parseSupatermProjectFile } from "@supaterm/shared/supatermProjectFile";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, type Msg } from "gt-i18n";

import { executeAtomQuery } from "./runtime.ts";

const READ_TIMEOUT_MS = 5_000;

/**
 * The action to run when `script` is chosen from `shown`. A saved one is run as shown. One the
 * file declares is read from disk again and found by name: its id depends on the other actions.
 */
export async function readActionToRun(
  registry: AtomRegistry.AtomRegistry,
  input: {
    readonly script: ProjectScript;
    readonly shown: ProjectActions;
    readonly file: Atom.Atom<AsyncResult.AsyncResult<ProjectReadFileResult, unknown>>;
    readonly resolve: (file: SupatermProjectFile | null) => ProjectActions;
  },
): Promise<{ readonly script: ProjectScript } | { readonly problem: string | Msg }> {
  const { script, shown } = input;
  if (!shown.file.some((action) => action.status === "on" && action.script.id === script.id)) {
    return { script };
  }
  // Starts over even while a read is in flight, which may have seen the file before its last save.
  const unmount = registry.mount(input.file);
  registry.refresh(input.file);
  const result = await executeAtomQuery(registry, input.file, {
    reportFailure: false,
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  }).finally(unmount);
  if (AsyncResult.isFailure(result)) {
    return { problem: msg("Could not read supaterm.json. Check the connection and try again.") };
  }
  const file =
    result.value.exists === false || result.value.truncated
      ? null
      : parseSupatermProjectFile(result.value.contents);
  const latest = input
    .resolve(file)
    .file.find((action) => action.status === "on" && action.script.name === script.name);
  return latest === undefined
    ? { problem: msg`“${{ name: script.name }}” is no longer in supaterm.json.` }
    : { script: latest.script };
}
