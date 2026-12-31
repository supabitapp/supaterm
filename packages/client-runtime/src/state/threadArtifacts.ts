import type { EnvironmentId, ThreadId, TurnItemId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { ORCHESTRATION_V2_WS_METHODS } from "@supaterm/contracts/orchestrationV2";
import type { ServerConfig } from "@supaterm/contracts/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { request, runStreamGuarded } from "../rpc/client.ts";
import { parseThreadKey, threadKey } from "./entities.ts";
import type { EnvironmentCatalogState } from "./connections.ts";
import type { EnvironmentShellState } from "./environmentShells.ts";
import type { ThreadStructure } from "./models.ts";
import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
  selectEnvironmentQueryData,
} from "./runtime.ts";
import type { createEnvironmentThreadDetailAtoms } from "./threadDetail.ts";

import {
  groupThreadArtifacts,
  type ArtifactGroup,
  type ArtifactVersion,
} from "../threadArtifacts.ts";
export type { ArtifactGroup, ArtifactVersion } from "../threadArtifacts.ts";
export { artifactFileExtension, filterArtifactGroups } from "../threadArtifacts.ts";

const hasProjection = (projection: ThreadStructure | null) => projection !== null;

export function createThreadArtifacts<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  details: Pick<
    ReturnType<typeof createEnvironmentThreadDetailAtoms>,
    "structureValueAtom" | "stateAtom"
  >,
  config: (id: EnvironmentId) => Atom.Atom<ServerConfig | null>,
  shellState: (id: EnvironmentId) => Atom.Atom<EnvironmentShellState>,
  catalog: Atom.Atom<EnvironmentCatalogState>,
) {
  const query = createEnvironmentQueryAtomFamily(runtime, {
    label: "thread-artifacts",
    refreshTrigger: ({ environmentId, input }) => {
      const signal = input.remote
        ? null
        : details
            .stateAtom({ environmentId, threadId: input.threadId })
            .pipe(Atom.map((state) => state.artifactRevision));
      const shell = shellState(environmentId);
      return Atom.make((get) => {
        const state = get(shell);
        return `${state.generation}:${state.artifactChanges?.get(input.threadId) ?? 0}:${signal ? get(signal) : ""}`;
      });
    },
    execute: (input: { readonly threadId: ThreadId; readonly remote: boolean }) =>
      runStreamGuarded(ORCHESTRATION_V2_WS_METHODS.listThreadArtifacts, {
        threadId: input.threadId,
      }).pipe(
        Stream.runCollect,
        Effect.map((chunks) => chunks.flat()),
      ),
  });
  type Failure = {
    key: string;
    label: string;
    environmentId: EnvironmentId;
    atom: ReturnType<typeof query> | null;
    canRetry: boolean;
  };
  const lists = Atom.family((key: string) =>
    Atom.make((get) => {
      const pending: Array<ScopedThreadRef & { label?: string }> = [parseThreadKey(key)];
      const visited = new Set<string>();
      const loadedSources = new Set<string>();
      const items: ArtifactVersion[] = [];
      const failures: Failure[] = [];
      for (const ref of pending) {
        const owner = threadKey(ref);
        if (visited.has(owner)) continue;
        visited.add(owner);
        const { environmentId, threadId } = ref;
        const server = get(config(environmentId));
        const available = server?.environment.capabilities.threadArtifacts === true;
        if (!available && owner === key) continue;
        if (owner === key && !get(details.structureValueAtom(ref, hasProjection))) continue;
        const atom = query({ environmentId, input: { threadId, remote: owner !== key } });
        const answer = available ? get(atom) : null;
        if (answer?._tag === "Success") loadedSources.add(owner);
        if (!answer || answer._tag === "Failure") {
          const entry = get(catalog).entries.get(environmentId);
          failures.push({
            key: owner,
            label: ref.label ?? "",
            environmentId,
            atom: available ? atom : null,
            canRetry:
              available || (server === null && !!entry?.enabled && !entry.unsupportedReason),
          });
        }
        if (!answer) continue;
        for (const item of AsyncResult.getOrElse(answer, () => [])) {
          if (item.kind === "remote") pending.push(item);
          else items.push({ ...item, environmentId, sourceKey: owner });
        }
      }
      const ownerTitles = new Map<EnvironmentId, Map<ThreadId, string>>();
      const groups = groupThreadArtifacts(items, ({ environmentId, threadId }) => {
        let titles = ownerTitles.get(environmentId);
        if (!titles) {
          const snapshot = Option.getOrUndefined(get.once(shellState(environmentId)).snapshot);
          titles = new Map(snapshot?.threads.map((t) => [t.id, t.title]));
          ownerTitles.set(environmentId, titles);
        }
        return titles.get(threadId);
      });
      return { groups, failures, loadedSources };
    }).pipe(Atom.setIdleTTL(0), Atom.withLabel("thread-artifacts:list")),
  );
  const empty = Atom.make({
    loadedSources: new Set<string>(),
    groups: [] as ArtifactGroup[],
    failures: [] as Failure[],
  });
  const thumbnails = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: "artifact-thumbnail",
    idleTtlMs: 0,
    completedTtlMs: 60_000,
    completeWhen: (image) => image !== null,
    subscribe: (input: { threadId: ThreadId; itemId: TurnItemId; attachmentId: string }) =>
      request(ORCHESTRATION_V2_WS_METHODS.getArtifactThumbnail, input).pipe(
        Effect.map((image) => (image ? `data:image/jpeg;base64,${image}` : null)),
        Stream.fromEffect,
      ),
  });
  const artifactThumbnailAtom = Atom.family(
    (item: Extract<ArtifactVersion, { kind: "render" }>) => {
      const { environmentId, threadId, itemId, attachmentId } = item;
      return Atom.make((get) => {
        if (!get(config(environmentId))?.environment.capabilities.artifactThumbnails) return null;
        return selectEnvironmentQueryData(
          get(thumbnails({ environmentId, input: { threadId, itemId, attachmentId } })),
        );
      }).pipe(Atom.setIdleTTL(0));
    },
  );
  return {
    threadArtifactsAtom: (ref: ScopedThreadRef | null) => (ref ? lists(threadKey(ref)) : empty),
    artifactThumbnailAtom,
  };
}
