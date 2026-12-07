import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { animationsSettled, placeRetained, type RetainedItem } from "~/lib/motion";

interface Discarded<T> extends RetainedItem<T> {
  readonly exited: boolean;
  readonly failed: boolean;
}

/**
 * A discarded item plays its exit while its removal is in flight, and a copy keeps its place until
 * the exit settles and the item leaves the list. A failed removal brings it back.
 */
export function useDiscardExits<T>(
  live: ReadonlyArray<T>,
  visible: ReadonlyArray<T>,
  getId: (item: T) => string,
) {
  const listRef = useRef<HTMLOListElement>(null);
  const [discarded, setDiscarded] = useState<ReadonlyArray<Discarded<T>>>([]);
  const liveIds = new Set(live.map(getId));
  const done = (entry: Discarded<T>) => (liveIds.has(entry.id) ? entry.failed : entry.exited);
  if (discarded.some(done)) setDiscarded((current) => current.filter((entry) => !done(entry)));
  const exiting = new Set(discarded.map((entry) => entry.id));
  const retained = discarded.filter((entry) => !liveIds.has(entry.id));
  const items = placeRetained(visible, getId, retained).shown;

  const discard = async (item: T, remove: () => Promise<boolean>) => {
    const id = getId(item);
    const after = items.slice(0, items.indexOf(item)).map(getId);
    const entry = { id, item, after, exited: false, failed: false };
    flushSync(() => setDiscarded((current) => [...current, entry]));
    const mark = (flag: "exited" | "failed") =>
      setDiscarded((current) =>
        current.map((other) => (other.id === id ? { ...other, [flag]: true } : other)),
      );
    const row = listRef.current?.querySelector(`[data-exit-id="${CSS.escape(id)}"]`);
    const exited = (row ? animationsSettled(row) : Promise.resolve()).then(() => mark("exited"));
    if (!(await remove())) mark("failed");
    await exited;
  };

  const presence = (id: string) => ({
    "data-exit-id": id,
    "data-ending-style": exiting.has(id) ? "" : undefined,
    inert: exiting.has(id) || undefined,
  });

  return {
    listRef,
    items,
    actionable: live.filter((item) => !exiting.has(getId(item))),
    discard,
    presence,
  };
}
