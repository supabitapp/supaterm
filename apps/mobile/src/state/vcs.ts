import {
  createVcsActionManager,
  createVcsEnvironmentAtoms,
} from "@supaterm/client-runtime/state/vcs";
import { createEnvironmentRpcCommand } from "@supaterm/client-runtime/state/runtime";
import { WS_METHODS } from "@supaterm/contracts/rpc";

import { connectionAtomRuntime } from "../connection/runtime";

export const vcsEnvironment = createVcsEnvironmentAtoms(connectionAtomRuntime);
export const vcsActionManager = createVcsActionManager(connectionAtomRuntime);
export const fetchVcsRefs = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:vcs:fetch-refs",
  tag: WS_METHODS.vcsListRefs,
});
