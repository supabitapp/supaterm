import { useEffect, useState, type ReactElement, type RefObject } from "react";

import { usePresence } from "~/hooks/usePresence";
import { animationsSettled, placeRetained } from "~/lib/motion";

const transition =
  "grid grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-200 ease-out data-enter:starting:grid-rows-[0fr] data-enter:starting:opacity-0 data-ending-style:grid-rows-[0fr] data-ending-style:opacity-0 motion-reduce:transition-none";

export function LineagePresence({ children }: { children: ReactElement | null }) {
  const presence = usePresence(children);
  return presence.value ? (
    <div {...presence.props} inert={presence.exiting} className={transition}>
      <div className="min-h-0 overflow-clip">{presence.value}</div>
    </div>
  ) : null;
}

const rowId = (row: ReactElement) => String(row.key);

export function LineageRows({
  children,
  listRef,
  pageSize,
}: {
  children: readonly ReactElement[];
  listRef: RefObject<HTMLUListElement | null>;
  pageSize: number | undefined;
}) {
  const [rows, setRows] = useState({
    pageSize,
    live: children,
    shown: children,
    entering: new Set<string>(),
    exiting: new Set<string>(),
  });
  if (rows.live !== children || rows.pageSize !== pageSize) {
    const ids = new Set(children.map(rowId));
    const previous = rows.shown.map(rowId);
    const removed = rows.shown.flatMap((item, index) =>
      ids.has(rowId(item)) ? [] : [{ id: rowId(item), item, after: previous.slice(0, index) }],
    );
    const previousIds = new Set(previous);
    const entering = new Set(
      rows.pageSize === pageSize ? [...ids].filter((id) => !previousIds.has(id)) : [],
    );
    setRows({ pageSize, live: children, entering, ...placeRetained(children, rowId, removed) });
  }

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- release inert rows after their CSS exits finish or are cancelled
  useEffect(() => {
    if (!rows.exiting.size) return;
    const elements = listRef.current?.querySelectorAll(":scope > li[inert]") ?? [];
    void Promise.all(Array.from(elements, (element) => animationsSettled(element))).then(() => {
      setRows((current) =>
        current === rows ? { ...current, shown: current.live, exiting: new Set() } : current,
      );
    });
  }, [rows, listRef]);

  return rows.shown.map((row) => {
    const id = rowId(row);
    const exiting = rows.exiting.has(id);
    return (
      <li
        key={id}
        inert={exiting}
        data-enter={rows.entering.has(id) ? "" : undefined}
        data-ending-style={exiting ? "" : undefined}
        className={transition}
      >
        <div className="min-h-0 overflow-clip">{row}</div>
      </li>
    );
  });
}
