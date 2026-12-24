import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { createFileRoute, notFound } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

const isEnvironmentId = Schema.is(EnvironmentId);
const isThreadId = Schema.is(ThreadId);

// A thread on a linked environment this client is not connected to, read through `viaEnvironmentId`.
// Its params are not named `environmentId` and `threadId`: those mean a thread this client can open.
export const Route = createFileRoute(
  "/_chat/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
)({
  validateSearch: (search): { connect?: true } =>
    search.connect === true ? { connect: true } : {},
  beforeLoad: ({ params }) => {
    if (
      !isEnvironmentId(params.viaEnvironmentId) ||
      !isEnvironmentId(params.linkedEnvironmentId) ||
      !isThreadId(params.linkedThreadId)
    ) {
      throw notFound();
    }
  },
  component: () => null,
});
