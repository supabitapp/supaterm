import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { createPendingAttachmentId } from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpPendingUploads from "../../mcp/McpPendingUploads.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as HandoffGit from "./HandoffGit.ts";
import * as HandoffImport from "./HandoffImport.ts";

it.effect("checks bundle ownership before looking up the upload", () =>
  Effect.gen(function* () {
    const handoffs = yield* HandoffImport.HandoffImport;
    const owners = yield* McpPendingUploads.McpPendingUploads;
    const attachmentId = createPendingAttachmentId("bundle");
    yield* owners.record(attachmentId).pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment-1"),
        capabilities: new Set<McpInvocationContext.McpCapability>(),
        issuedAt: 0,
        requestNamespace: "client:sender",
        thread: undefined,
        client: undefined,
      }),
    );

    const failure = yield* handoffs
      .applyBundle({
        projectId: ProjectId.make("project-1"),
        repoRoot: "/unused",
        handoffId: "handoff",
        uploadOwner: "client:other",
        fenced: false,
        bundle: { attachmentId, branch: null, tip: "", snapshot: "" },
      })
      .pipe(Effect.flip);

    expect(failure).toMatchObject({
      code: "invalid_request",
      message: "Only the caller that prepared a pending upload can import it.",
    });
    expect(owners.owns(attachmentId, "client:sender")).toBe(true);
  }).pipe(
    Effect.provide(
      Layer.merge(HandoffImport.layer, McpPendingUploads.layer).pipe(
        Layer.provide(HandoffGit.layer.pipe(Layer.provide(VcsProcess.layer))),
        Layer.provide(ServerSettings.layerTest()),
        Layer.provide(
          ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-handoff-import-" }),
        ),
        Layer.provide(NodeServices.layer),
      ),
    ),
  ),
);
