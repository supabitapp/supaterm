import { createThreadArtifacts } from "@supaterm/client-runtime/state/threadArtifacts";
import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentShell } from "./shell";
import { serverEnvironment } from "./server";
import { environmentThreadDetails } from "./threads";

export const { threadArtifactsAtom, artifactThumbnailAtom } = createThreadArtifacts(
  connectionAtomRuntime,
  environmentThreadDetails,
  serverEnvironment.configValueAtom,
  environmentShell.stateValueAtom,
  environmentCatalog.catalogValueAtom,
);
