import { createThreadArtifacts } from "@supaterm/client-runtime/state/threadArtifacts";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentShell } from "./shell";
import { serverEnvironment } from "./server";
import { environmentThreadDetails } from "./threads";

export const threadArtifactsAtom = createThreadArtifacts(
  connectionAtomRuntime,
  environmentThreadDetails,
  serverEnvironment.configValueAtom,
  environmentShell.stateValueAtom,
);
