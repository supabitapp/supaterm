import { type addUsageSourceTo } from "@supaterm/client-runtime/usage-sources";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";

import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";

export const updateUsageSources: Parameters<typeof addUsageSourceTo>[3] = (environmentId, patch) =>
  runAtomCommand(
    appAtomRegistry,
    serverEnvironment.updateSettings,
    { environmentId, input: { patch } },
    // A failure's cause can hold the key, so it's shown and not logged.
    { reportFailure: false, reportDefect: false },
  );
