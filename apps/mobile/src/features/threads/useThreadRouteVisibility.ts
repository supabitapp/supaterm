import { useAtomValue } from "@effect/atom-react";
import { parseThreadKey, threadKey } from "@supaterm/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import {
  threadFamilyRead,
  threadRouteTagVisibility,
  visibilityParentKey,
} from "@supaterm/client-runtime/state/threads";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useState } from "react";

import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { appAtomRegistry } from "../../state/atom-registry";
import { useQuietThreadShell } from "../../state/entities";
import { threadFamilies } from "../../state/threads";
import { threadRouteMissesFamily, threadRouteVisibility } from "./thread-route-family";

const NO_FAMILY = Atom.make(undefined);
const FAMILY_WAIT_MS = 5_000;

/** Keeps the family of the thread `key` in the thread list, and returns whether it is in there. */
function useMountedFamily(key: string | null): boolean {
  const [mergedKey, setMergedKey] = useState<string | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- holds the open thread's family in the thread family registry until the route leaves it
  useEffect(() => {
    if (key === null) return;
    const ref = parseThreadKey(key);
    const release = threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId);
    // oxlint-disable-next-line react/set-state-in-effect -- Records that the family reached the registry, which the effect just did.
    setMergedKey(key);
    return () => {
      release();
      setMergedKey(null);
    };
  }, [key]);
  return key !== null && mergedKey === key;
}

/**
 * `threadRouteTagVisibility` for an open thread, which reads the thread's family before it calls
 * the thread hidden. `family` tells whether that answer is still out, or took too long.
 */
export function useThreadRouteVisibility(
  input: Parameters<typeof threadRouteTagVisibility>[0] & {
    readonly shell: EnvironmentThreadShell | null;
  },
): {
  readonly visibility: ReturnType<typeof threadRouteTagVisibility>;
  readonly family: "waiting" | "expired" | null;
} {
  const { ref, shell } = input;
  const key = ref === null ? null : threadKey(ref);
  const tagVisibility = threadRouteTagVisibility(input);
  const listedHidden = key !== null && input.hiddenKeys.has(key);
  const listedParentKey =
    listedHidden && ref !== null && shell !== null
      ? visibilityParentKey(ref.environmentId, {
          lineage: shell.lineage,
          delegatedFrom: shell.delegatedFrom ?? undefined,
        })
      : null;
  const listedParent = useQuietThreadShell(
    listedParentKey === null ? null : parseThreadKey(listedParentKey),
  );
  const missesFamily = threadRouteMissesFamily({
    tagVisibility,
    listed: listedHidden,
    parent: listedHidden
      ? listedParentKey === null
        ? "none"
        : listedParent === null
          ? "missing"
          : "loaded"
      : input.loadedParentKey === null
        ? "missing"
        : "loaded",
  });

  // The parent's row lasts only as long as its family is held, so finding it must not let go.
  const [heldKey, setHeldKey] = useState<string | null>(null);
  const nextHeldKey = missesFamily || heldKey === key ? key : null;
  if (nextHeldKey !== heldKey) setHeldKey(nextHeldKey);
  const merged = useMountedFamily(heldKey);
  const reading = useAtomValue(
    missesFamily && ref !== null
      ? threadFamilies.familyAtom(ref.environmentId, ref.threadId)
      : NO_FAMILY,
    (family) => family !== undefined && threadFamilyRead(family) === "pending",
  );
  // An answer kept from an earlier visit is not in the rows until the family is held.
  const waiting = missesFamily && (!merged || reading);

  const [openKey, setOpenKey] = useState<string | null>(null);
  const wasOpen = key !== null && openKey === key;
  const visibility = threadRouteVisibility({ tagVisibility, awaitsFamily: waiting, wasOpen });
  const isOpen =
    visibility !== "hidden" && (wasOpen || (visibility === "visible" && shell !== null));
  const nextOpenKey = isOpen ? key : null;
  if (nextOpenKey !== openKey) setOpenKey(nextOpenKey);

  const waits = waiting && visibility === "pending";
  // An offline or silent environment may never answer.
  const expired = useDelayedStatus(key ?? "", waits ? true : null, FAMILY_WAIT_MS) !== null;
  return { visibility, family: waits ? (expired ? "expired" : "waiting") : null };
}
