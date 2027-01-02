import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { createFileRoute } from "@tanstack/react-router";

import { turnOnFleetComputer } from "../state/fleet";

// _chat owns ChatView; omitting component avoids fetching an empty code-split chunk on entry.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  beforeLoad: ({ params, preload }) => {
    // Not awaited: the page says that it is connecting, as for any other computer.
    if (!preload) void turnOnFleetComputer(EnvironmentId.make(params.environmentId));
  },
});
