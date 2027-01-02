import { createCaptainDeletionNote } from "@supaterm/client-runtime/state/threads";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells, threadFamilies } from "../../state/threads";

export const captainDeletionNote = createCaptainDeletionNote({
  registry: appAtomRegistry,
  families: threadFamilies,
  descendantSubagentsAtom: environmentThreadShells.descendantSubagentsAtom,
});
