import {
  createVcsActionManager,
  createVcsEnvironmentAtoms,
} from "@supaterm/client-runtime/state/vcs";
import { createEnvironmentRpcCommand } from "@supaterm/client-runtime/state/runtime";
import { WS_METHODS } from "@supaterm/contracts/rpc";

import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime";
import { whenLaunchQuiet } from "../lib/launchSettled";

export const vcsEnvironment = createVcsEnvironmentAtoms(connectionAtomRuntime, {
  // Home reads the refs of every project that has a draft.
  beforeCachedRefresh: Effect.promise(whenLaunchQuiet),
});
export const vcsActionManager = createVcsActionManager(connectionAtomRuntime);
export const fetchVcsRefs = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:vcs:fetch-refs",
  tag: WS_METHODS.vcsListRefs,
});
