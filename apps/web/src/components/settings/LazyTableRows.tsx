import { type ReactNode, useState } from "react";

import { observeIntersection } from "~/lib/observeIntersection";

const CHUNK_SIZE = 50;

/**
 * Table bodies for a long settings list. Each chunk of rows mounts only near the visible part of
 * the settings scroller and otherwise keeps its last measured height.
 */
export function LazyTableRows<T>({
  items,
  estimatedRowHeight,
  renderRow,
}: {
  readonly items: ReadonlyArray<T>;
  readonly estimatedRowHeight: number;
  readonly renderRow: (item: T) => ReactNode;
}) {
  return Array.from({ length: Math.ceil(items.length / CHUNK_SIZE) }, (_, index) => {
    const chunk = items.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE);
    return (
      <LazyTableChunk
        key={index}
        rowCount={chunk.length}
        initiallyMounted={index === 0}
        estimatedRowHeight={estimatedRowHeight}
        renderRows={() => chunk.map(renderRow)}
      />
    );
  });
}

function LazyTableChunk({
  rowCount,
  initiallyMounted,
  estimatedRowHeight,
  renderRows,
}: {
  readonly rowCount: number;
  readonly initiallyMounted: boolean;
  readonly estimatedRowHeight: number;
  readonly renderRows: () => ReactNode;
}) {
  const [view, setView] = useState({ near: initiallyMounted, rowHeight: estimatedRowHeight });
  return (
    <tbody
      ref={(node) => {
        if (!node) return;
        return observeIntersection(
          node,
          (entry) =>
            setView({
              near: entry.isIntersecting,
              rowHeight: entry.boundingClientRect.height / rowCount,
            }),
          { root: node.closest("[data-settings-page-scroll]"), rootMargin: "1200px 0px" },
        );
      }}
      className="[&:last-child_tr:last-child]:border-0"
    >
      {view.near ? (
        renderRows()
      ) : (
        <tr aria-hidden className="border-b">
          <td style={{ height: view.rowHeight * rowCount }} />
        </tr>
      )}
    </tbody>
  );
}
