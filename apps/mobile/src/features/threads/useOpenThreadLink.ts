import { RegistryContext } from "@effect/atom-react";
import { resolveLinkedThreadOpen } from "@supaterm/client-runtime/linked-thread";
import { turnsOnWhenOpened } from "@supaterm/client-runtime/state/fleet";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { useContext } from "react";

import {
  useLinkedEnvironmentNameReader,
  useSupportsLinkedThreadReads,
} from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { useOpenLinkedThread, useOpenLinkedThreadRead } from "./useOpenLinkedThread";

/**
 * Opens a thread that a link or chip in `viaEnvironmentId` points at: in place when this app is
 * connected to its environment or can switch that fleet computer on, else read-only through `viaEnvironmentId`'s link to it.
 */
export function useOpenThreadLink(viaEnvironmentId: EnvironmentId | null) {
  const registry = useContext(RegistryContext);
  const openThread = useOpenLinkedThread();
  const reads = useSupportsLinkedThreadReads(viaEnvironmentId);
  const linkedName = useLinkedEnvironmentNameReader(reads ? viaEnvironmentId : null);
  const openLinkedRead = useOpenLinkedThreadRead();
  return (thread: ScopedThreadRef, title: string | null = null) => {
    const label = linkedName(thread.environmentId);
    const own = registry.get(environmentPresentations.presentationAtom(thread.environmentId));
    if (
      !turnsOnWhenOpened(own?.entry) &&
      viaEnvironmentId !== null &&
      label !== undefined &&
      resolveLinkedThreadOpen({
        environmentId: thread.environmentId,
        viaEnvironmentId,
        own: own ? { connected: own.connection.phase === "connected" } : undefined,
        linked: true,
      }) === "linked"
    ) {
      openLinkedRead(thread, { viaEnvironmentId, label }, title);
      return;
    }
    openThread({
      environmentId: String(thread.environmentId),
      threadId: String(thread.threadId),
    });
  };
}
