import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, type SortingStrategy, useSortable } from "@dnd-kit/sortable";
import {
  addHomeWidget,
  availableHomeWidgets,
  HOME_WIDGET_SIZE_IDS,
  HOME_WIDGET_SIZES,
  HOME_WIDGETS,
  homeWidgetNeighbor,
  isDefaultHomeLayout,
  moveHomeWidget,
  removeHomeWidget,
  resizeHomeWidget,
  snapHomeWidgetSize,
  stepHomeWidgetSize,
  type HomeLayout,
  type HomeWidgetDirection,
  type HomeWidgetId,
  type HomeWidgetPlacement,
  type HomeWidgetSize,
} from "@supaterm/client-runtime/home-layout";
import {
  CheckIcon,
  ExpandIcon,
  GripVerticalIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { HomeWidgetBody } from "./HomeWidgetBody";
import { HomeWidgetCard } from "./HomeWidgetCard";
import { HOME_GRID_CLASS, homeWidgetSpanClassName } from "./homeGrid";
import { HOME_WIDGET_ICONS } from "./homeWidgetIcons";
import { useHomeGridMotion } from "./useHomeGridMotion";

const HINT_ID = "home-widgets-customize-hint";

const ARROW_DIRECTIONS: Partial<Record<string, HomeWidgetDirection>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

const gridColumnsOf = (grid: Element) =>
  getComputedStyle(grid).gridTemplateColumns.split(" ").length;

function SizeChips({
  name,
  size,
  onResize,
}: {
  readonly name: string;
  readonly size: HomeWidgetSize;
  readonly onResize: (size: HomeWidgetSize, animate: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div
      role="group"
      aria-label={gt`${{ name }} size`}
      className="absolute start-1.5 bottom-1.5 flex items-center rounded-md border bg-popover p-0.5 shadow-xs/5 transition-opacity duration-150 ease-out motion-reduce:transition-none starting:opacity-0"
    >
      {HOME_WIDGET_SIZE_IDS.map((candidate) => {
        const { columns, rows, label, short } = HOME_WIDGET_SIZES[candidate];
        const description = gt`${{ size: m(label) }}, ${{ columns }} by ${{ rows }}`;
        return (
          <Tooltip key={candidate}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-pressed={candidate === size}
                  aria-label={description}
                  onClick={(event) => onResize(candidate, event.detail > 0)}
                  className={cn(
                    "h-5 min-w-6 rounded-sm px-1 text-2xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-8 pointer-coarse:min-w-8",
                    candidate === size
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                />
              }
            >
              {m(short)}
            </TooltipTrigger>
            <TooltipPopup>{description}</TooltipPopup>
          </Tooltip>
        );
      })}
    </div>
  );
}

interface ResizeOrigin {
  readonly x: number;
  readonly y: number;
  readonly columns: number;
  readonly rows: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
}

function EditableHomeWidget({
  placement,
  attachHandle,
  onResize,
  onMove,
  onRemove,
}: {
  readonly placement: HomeWidgetPlacement;
  readonly attachHandle: (id: HomeWidgetId, handle: HTMLButtonElement | null) => void;
  readonly onResize: (size: HomeWidgetSize, animate: boolean) => void;
  readonly onMove: (direction: HomeWidgetDirection) => void;
  readonly onRemove: (animate: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { setNodeRef, setActivatorNodeRef, listeners, isDragging, isOver } = useSortable({
    id: placement.id,
  });
  const resizeOrigin = useRef<ResizeOrigin | null>(null);
  const name = m(HOME_WIDGETS[placement.id].label);

  const onHandleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    // Some layouts type a bracket with Alt, or with AltGr, which Windows reports as Ctrl+Alt.
    if (event.metaKey || (event.ctrlKey && !event.getModifierState("AltGraph"))) return;
    if (event.key === "[" || event.key === "]") {
      event.preventDefault();
      onResize(stepHomeWidgetSize(placement.size, event.key === "]" ? 1 : -1), false);
      return;
    }
    if (event.altKey) return;
    const direction = ARROW_DIRECTIONS[event.key];
    if (direction !== undefined) {
      event.preventDefault();
      onMove(direction);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onRemove(false);
    }
  };

  const startResize = (event: PointerEvent<HTMLSpanElement>) => {
    const item = event.currentTarget.closest("li");
    const grid = item?.parentElement;
    if (!item || !grid) return;
    event.preventDefault();
    const gap = Number.parseFloat(getComputedStyle(grid).columnGap) || 0;
    const rect = item.getBoundingClientRect();
    const { columns, rows } = HOME_WIDGET_SIZES[placement.size];
    // A narrow grid draws a widget in fewer columns than its size names, so the drag counts
    // cells from the size, not from what is drawn: a grab that does not move changes nothing.
    resizeOrigin.current = {
      x: event.clientX,
      y: event.clientY,
      columns,
      rows,
      cellWidth: (rect.width + gap) / Math.min(columns, gridColumnsOf(grid)),
      cellHeight: (rect.height + gap) / rows,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const resizeToPointer = (event: PointerEvent<HTMLSpanElement>) => {
    const origin = resizeOrigin.current;
    if (origin === null) return;
    const columns = origin.columns + Math.round((event.clientX - origin.x) / origin.cellWidth);
    const rows = origin.rows + Math.round((event.clientY - origin.y) / origin.cellHeight);
    onResize(snapHomeWidgetSize(Math.max(1, columns), Math.max(1, rows), placement.size), true);
  };
  const endResize = () => {
    resizeOrigin.current = null;
  };

  return (
    <li
      ref={setNodeRef}
      data-home-grid-item={placement.id}
      className={cn(
        // Opaque under the see-through card, so a card gliding over another hides it.
        "relative rounded-xl bg-background transition-opacity duration-150 ease-out motion-reduce:transition-none",
        homeWidgetSpanClassName(placement.size),
        isDragging && "opacity-40",
      )}
    >
      <HomeWidgetCard.Root
        aria-label={name}
        className={cn(
          "transition-[box-shadow,border-color] duration-150 ease-out motion-reduce:transition-none",
          isOver && !isDragging ? "border-ring ring-2 ring-ring/40 ring-inset" : "border-dashed",
        )}
      >
        <HomeWidgetCard.Header className="flex-nowrap gap-x-1 px-1">
          <button
            ref={(handle) => {
              setActivatorNodeRef(handle);
              attachHandle(placement.id, handle);
            }}
            type="button"
            aria-label={gt`Move ${{ name }}`}
            aria-describedby={HINT_ID}
            data-home-widget-handle=""
            {...listeners}
            onKeyDown={onHandleKeyDown}
            className="flex h-7 min-w-0 flex-1 cursor-grab touch-none items-center gap-2 rounded-md px-2 text-start outline-none select-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing"
          >
            <GripVerticalIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-sm font-medium">{name}</span>
          </button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Remove ${{ name }}`}
            onClick={(event) => onRemove(event.detail > 0)}
          >
            <XIcon />
          </Button>
        </HomeWidgetCard.Header>
        <HomeWidgetCard.Body
          inert
          className="pb-9 opacity-60 transition-opacity duration-150 ease-out motion-reduce:transition-none starting:opacity-100"
        >
          <HomeWidgetBody id={placement.id} />
        </HomeWidgetCard.Body>
      </HomeWidgetCard.Root>
      <SizeChips name={name} size={placement.size} onResize={onResize} />
      <span
        aria-hidden
        onPointerDown={startResize}
        onPointerMove={resizeToPointer}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        className="absolute end-1.5 bottom-1.5 flex size-6 cursor-se-resize touch-none items-center justify-center rounded-md border bg-popover text-muted-foreground shadow-xs/5 transition-opacity duration-150 ease-out hover:text-foreground motion-reduce:transition-none pointer-coarse:size-8 starting:opacity-0"
      >
        <ExpandIcon className="size-3 rotate-90" />
      </span>
    </li>
  );
}

function AddWidgetMenu({
  available,
  onAdd,
  trigger,
}: {
  readonly available: ReadonlyArray<HomeWidgetId>;
  readonly onAdd: (id: HomeWidgetId, animate: boolean) => void;
  readonly trigger: ReactElement;
}) {
  const m = useMessages();
  return (
    <Menu>
      <MenuTrigger render={trigger} />
      <MenuPopup align="end">
        {available.map((id) => {
          const Icon = HOME_WIDGET_ICONS[id];
          return (
            <MenuItem key={id} onClick={(event) => onAdd(id, event.detail > 0)}>
              <Icon />
              <span className="flex min-w-0 flex-col py-0.5">
                <span>{m(HOME_WIDGETS[id].label)}</span>
                <span className="text-xs text-muted-foreground">
                  {m(HOME_WIDGETS[id].description)}
                </span>
              </span>
            </MenuItem>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}

// Widgets differ in size, so dnd-kit's displacement preview would put them where the grid
// never does. The drop target is outlined instead and the grid reflows on drop.
const noDisplacement: SortingStrategy = () => null;

export function HomeWidgetEditor({
  layout,
  onLayoutChange,
  onReset,
  onDone,
}: {
  readonly layout: HomeLayout;
  readonly onLayoutChange: (layout: HomeLayout) => void;
  readonly onReset: () => void;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const [dragging, setDragging] = useState<HomeWidgetId | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const { grid, glide } = useHomeGridMotion(layout);
  const handles = useRef(new Map<HomeWidgetId, HTMLButtonElement>());
  const addButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<HomeWidgetId | "add" | null>(layout[0]?.id ?? "add");
  const available = availableHomeWidgets(layout);
  const DragIcon = dragging ? HOME_WIDGET_ICONS[dragging] : null;
  const nameOf = (id: HomeWidgetId) => m(HOME_WIDGETS[id].label);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- DOM focus lands on the first widget on entry, then follows the one a key press moved or the neighbor of a removed one, once the new order is on screen
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    if (target !== "add" && !layout.some((placement) => placement.id === target)) return;
    pendingFocus.current = null;
    (target === "add" ? addButton.current : handles.current.get(target))?.focus();
  }, [layout]);

  const handleDragStart = ({ active }: DragStartEvent) => {
    setDragging(layout.find((placement) => placement.id === active.id)?.id ?? null);
  };
  const handleDragEnd = ({ over }: DragEndEvent) => {
    setDragging(null);
    const index = layout.findIndex((placement) => placement.id === over?.id);
    if (dragging !== null && index !== -1 && over?.id !== dragging) {
      glide(true);
      onLayoutChange(moveHomeWidget(layout, dragging, index));
    }
  };

  const moveToward = (id: HomeWidgetId, direction: HomeWidgetDirection) => {
    const target = homeWidgetNeighbor(
      layout,
      id,
      direction,
      grid.current ? gridColumnsOf(grid.current) : 1,
    );
    const index = layout.findIndex((placement) => placement.id === target);
    if (index === -1) return;
    pendingFocus.current = id;
    glide(false);
    onLayoutChange(moveHomeWidget(layout, id, index));
    setAnnouncement(
      gt`${{ name: nameOf(id) }}, ${{ position: index + 1 }} of ${{ count: layout.length }}`,
    );
  };
  const resize = (id: HomeWidgetId, size: HomeWidgetSize, animate: boolean) => {
    if (layout.some((placement) => placement.id === id && placement.size === size)) return;
    glide(animate);
    onLayoutChange(resizeHomeWidget(layout, id, size));
    setAnnouncement(gt`${{ name: nameOf(id) }}, ${{ size: m(HOME_WIDGET_SIZES[size].label) }}`);
  };
  const remove = (id: HomeWidgetId, animate: boolean) => {
    const index = layout.findIndex((placement) => placement.id === id);
    pendingFocus.current = (layout[index + 1] ?? layout[index - 1])?.id ?? "add";
    glide(animate);
    onLayoutChange(removeHomeWidget(layout, id));
    setAnnouncement(gt`${{ name: nameOf(id) }} removed`);
  };
  const add = (id: HomeWidgetId, animate: boolean) => {
    pendingFocus.current = id;
    glide(animate);
    onLayoutChange(addHomeWidget(layout, id));
    setAnnouncement(gt`${{ name: nameOf(id) }} added`);
  };

  return (
    <div
      className="group/customize flex flex-col gap-1.5"
      onKeyDown={(event) => {
        // A menu's own Escape arrives here through React from outside this element.
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          dragging === null &&
          event.target instanceof Node &&
          event.currentTarget.contains(event.target)
        ) {
          onDone();
        }
      }}
    >
      <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1.5">
        <div className="flex min-w-0 flex-1 basis-96 flex-wrap items-baseline gap-x-2">
          <h2 className="text-sm font-medium">
            <T>Customize widgets</T>
          </h2>
          <p className="text-xs text-muted-foreground group-has-[[data-home-widget-handle]:focus-visible]/customize:hidden">
            <T>Drag a heading to move a widget, or its corner to resize it.</T>
          </p>
          <p
            id={HINT_ID}
            className="hidden text-xs text-muted-foreground group-has-[[data-home-widget-handle]:focus-visible]/customize:block"
          >
            <T>
              Arrow keys move, <kbd className="font-mono">[</kbd> and{" "}
              <kbd className="font-mono">]</kbd> resize, Delete removes.
            </T>
          </p>
        </div>
        <Button
          variant="ghost-muted"
          size="xs"
          disabled={isDefaultHomeLayout(layout)}
          onClick={(event) => {
            glide(event.detail > 0);
            onReset();
          }}
        >
          <RotateCcwIcon />
          <T context="verb, restores the default widgets">Reset</T>
        </Button>
        <AddWidgetMenu
          available={available}
          onAdd={add}
          trigger={
            <Button ref={addButton} variant="outline" size="xs" disabled={available.length === 0}>
              <PlusIcon />
              <T>Add widget</T>
            </Button>
          }
        />
        <Button size="xs" onClick={onDone}>
          <CheckIcon />
          <T context="finishes customizing">Done</T>
        </Button>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setDragging(null)}
      >
        <SortableContext items={layout.map((placement) => placement.id)} strategy={noDisplacement}>
          <ul ref={grid} className={HOME_GRID_CLASS}>
            {layout.map((placement) => (
              <EditableHomeWidget
                key={placement.id}
                placement={placement}
                attachHandle={(id, handle) => {
                  if (handle) handles.current.set(id, handle);
                  else handles.current.delete(id);
                }}
                onResize={(size, animate) => resize(placement.id, size, animate)}
                onMove={(direction) => moveToward(placement.id, direction)}
                onRemove={(animate) => remove(placement.id, animate)}
              />
            ))}
            {available.length > 0 ? (
              <li data-home-grid-item="add" className="min-w-0">
                <AddWidgetMenu
                  available={available}
                  onAdd={add}
                  trigger={
                    <button
                      type="button"
                      className="flex size-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border/60 text-sm text-muted-foreground outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      <PlusIcon className="size-4" />
                      <T>Add widget</T>
                    </button>
                  }
                />
              </li>
            ) : null}
          </ul>
        </SortableContext>
        <DragOverlay dropAnimation={null}>
          {dragging && DragIcon ? (
            <div className="flex h-9 w-fit items-center gap-2 rounded-lg border bg-popover px-3 text-sm font-medium shadow-lg transition-[opacity,scale] duration-150 ease-drawer motion-reduce:transition-none starting:scale-95 starting:opacity-0">
              <DragIcon className="size-3.5 text-muted-foreground" />
              {nameOf(dragging)}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
