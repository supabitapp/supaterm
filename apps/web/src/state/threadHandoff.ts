import { errorI18nMessage, translatableError } from "@supaterm/client-runtime/errors";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { supportsThreadHandoff } from "@supaterm/client-runtime/link-request";
import { resolveAssetUrl } from "@supaterm/client-runtime/state/assets";
import { createThreadHandoffEnvironmentAtoms } from "@supaterm/client-runtime/state/peerLinks";
import { awaitAtomResult } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-react";

import { createThreadDialog } from "../components/chat/threadOverlayRetention";
import {
  canMoveComposerDraft,
  restoreComposerHandoffFiles,
  type UploadedComposerDraftFile,
} from "../composerDraftStore";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { assetEnvironment } from "./assets";
import { environmentPresentations } from "./presentation";
import { environmentSession } from "./session";

export const REMOVE_PASTED_KEYS_BEFORE_HANDOFF = msg(
  "Remove pasted keys from the draft before moving this thread.",
);

const commands = createThreadHandoffEnvironmentAtoms(connectionAtomRuntime);

export async function readHandoffFile(
  registry: AtomRegistry.AtomRegistry,
  file: UploadedComposerDraftFile,
  signal: AbortSignal,
): Promise<File> {
  const environmentId = file.uploadEnvironmentId;
  const failure = translatableError(msg`Could not restore attachment: ${{ name: file.name }}`);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  const connection = await Effect.runPromise(
    AtomRegistry.toStream(
      registry,
      environmentSession.preparedConnectionValueAtom(environmentId),
    ).pipe(
      Stream.filter(Option.isSome),
      Stream.runHead,
      Effect.map(Option.flatten),
      Effect.map(Option.getOrNull),
    ),
    { signal: deadline },
  ).catch(() => null);
  if (!connection) throw failure;

  const asset = await Effect.runPromise(
    awaitAtomResult(
      registry,
      assetEnvironment.createUrl({
        environmentId,
        input: { resource: { _tag: "attachment", attachmentId: file.uploadedAttachmentId } },
      }),
    ),
    { signal: deadline },
  ).catch(() => null);
  const url = asset && resolveAssetUrl(connection.httpBaseUrl, asset.relativeUrl);
  if (!url) throw failure;

  const blob = await fetch(url, { signal: deadline })
    .then((response) => (response.ok ? response.blob() : null))
    .catch(() => null);
  if (!blob || blob.size !== file.sizeBytes) throw failure;
  return new File([blob], file.name, { type: file.mimeType });
}

export const threadHandoffEnvironment = {
  ...commands,
  start: {
    ...commands.start,
    run: Effect.fn("WebThreadHandoff.start")(function* (
      registry: Parameters<typeof commands.start.run>[0],
      target: Parameters<typeof commands.start.run>[1],
    ) {
      const from = scopeThreadRef(target.environmentId, target.input.threadId);
      if (!canMoveComposerDraft(from)) {
        return yield* Effect.fail(translatableError(REMOVE_PASTED_KEYS_BEFORE_HANDOFF));
      }
      yield* Effect.tryPromise({
        try: (signal) =>
          restoreComposerHandoffFiles(
            from,
            target.input.environmentId,
            (file) => readHandoffFile(registry, file, signal),
            signal,
          ),
        catch: (failure) =>
          translatableError(...(errorI18nMessage(failure) ?? [msg("Could not read this file.")])),
      });
      if (!canMoveComposerDraft(from)) {
        return yield* Effect.fail(translatableError(REMOVE_PASTED_KEYS_BEFORE_HANDOFF));
      }
      return yield* commands.start.run(registry, target);
    }),
  },
};

export const canMoveThreadsAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make(
    (get) =>
      environmentId !== null &&
      supportsThreadHandoff(get(environmentPresentations.serverConfigsAtom).get(environmentId)) &&
      get(threadHandoffEnvironment.start.permissionAtom(environmentId)),
  ).pipe(Atom.withLabel(`thread-handoff:available:${environmentId}`)),
);

export function readCanMoveThreads(environmentId: EnvironmentId): boolean {
  return appAtomRegistry.get(canMoveThreadsAtom(environmentId));
}

export const threadHandoffDialog = createThreadDialog("thread-handoff:dialog-thread");
export const openThreadHandoffDialog = threadHandoffDialog.open;

export const dismissedThreadHandoffsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("thread-handoff:dismissed"),
);
