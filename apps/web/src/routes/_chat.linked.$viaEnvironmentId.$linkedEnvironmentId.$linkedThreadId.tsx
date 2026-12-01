import { EnvironmentId, ThreadId } from "@supaterm/contracts";
import { createFileRoute, notFound } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

import { LinkedThreadPage } from "../components/chat/LinkedThreadPage";

const isEnvironmentId = Schema.is(EnvironmentId);
const isThreadId = Schema.is(ThreadId);

// A thread on a linked environment this client is not connected to, read through `viaEnvironmentId`.
// Its params are not named `environmentId` and `threadId`: those mean a thread this client can open.
export const Route = createFileRoute(
  "/_chat/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
)({
  beforeLoad: ({ params }) => {
    if (
      !isEnvironmentId(params.viaEnvironmentId) ||
      !isEnvironmentId(params.linkedEnvironmentId) ||
      !isThreadId(params.linkedThreadId)
    ) {
      throw notFound();
    }
  },
  component: function LinkedThreadRoute() {
    const params = Route.useParams();
    return (
      <LinkedThreadPage
        viaEnvironmentId={EnvironmentId.make(params.viaEnvironmentId)}
        environmentId={EnvironmentId.make(params.linkedEnvironmentId)}
        threadId={ThreadId.make(params.linkedThreadId)}
      />
    );
  },
});
