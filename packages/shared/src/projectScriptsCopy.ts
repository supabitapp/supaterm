import type { ProjectScript } from "@supaterm/contracts/project";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

/** @public */
export function projectScriptMenuLabel(script: ProjectScript, resolve: M = mSource): string {
  const name = script.name;
  if (script.runOnWorktreeCreate && script.runOnDone) {
    return resolve(msg`${{ name }} (setup, on done)`);
  }
  if (script.runOnWorktreeCreate) return resolve(msg`${{ name }} (setup)`);
  if (script.runOnDone) return resolve(msg`${{ name }} (on done)`);
  return name;
}
