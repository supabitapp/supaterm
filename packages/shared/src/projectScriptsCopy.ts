import type { ProjectScript } from "@supaterm/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

/** @public */
export function projectScriptMenuLabel(script: ProjectScript, resolve: M = mFallback): string {
  const name = script.name;
  if (script.runOnWorktreeCreate && script.runOnDone) {
    return resolve(msg`${{ name }} (setup, on done)`);
  }
  if (script.runOnWorktreeCreate) return resolve(msg`${{ name }} (setup)`);
  if (script.runOnDone) return resolve(msg`${{ name }} (on done)`);
  return name;
}
