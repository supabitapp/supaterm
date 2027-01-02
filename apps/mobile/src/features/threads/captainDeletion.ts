import { createCaptainDeletionNote } from "@supaterm/client-runtime/state/threads";

import { appAtomRegistry } from "../../state/atom-registry";
import { orchestrationEnvironment } from "../../state/orchestration";

export const captainDeletionNote = createCaptainDeletionNote({
  registry: appAtomRegistry,
  captainDeletion: orchestrationEnvironment.captainDeletion,
});
