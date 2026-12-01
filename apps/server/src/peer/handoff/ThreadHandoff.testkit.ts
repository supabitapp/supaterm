import * as McpPendingUploads from "../../mcp/McpPendingUploads.ts";
import * as Layer from "effect/Layer";

import * as HandoffImport from "./HandoffImport.ts";
import * as ThreadHandoff from "./ThreadHandoff.ts";

export const layerUnused = Layer.mergeAll(
  McpPendingUploads.layer,
  Layer.mock(ThreadHandoff.ThreadHandoff)({}),
  Layer.mock(HandoffImport.HandoffImport)({}),
);
