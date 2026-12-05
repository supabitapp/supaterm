import {
  DndContext,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, type SortingStrategy, useSortable } from "@dnd-kit/sortable";
import {
  HOME_WIDGET_SIZE_IDS,
  HOME_WIDGET_SIZES,
  HOME_WIDGETS,
  moveHomeWidget,
  removeHomeWidget,
  resizeHomeWidget,
  type HomeLayout,
  type HomeWidgetId,
  type HomeWidgetPlacement,
  type HomeWidgetSize,
} from "@supaterm/client-runtime/home-layout";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  GripVerticalIcon,
  XIcon,
} from "@supaterm/icons";
import { useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../ui/menu";
import { HomeWidgetCard } from "./HomeWidgetCard";
import { HOME_WIDGET_VIEWS } from "./homeWidgetViews";

const GRID_CLASS =
  "grid auto-rows-[11rem] grid-flow-row-dense grid-cols-1 gap-3 @xl/home:grid-cols-2 @4xl/home:grid-cols-4";

type SizeCells = (typeof HOME_WIDGET_SIZES)[HomeWidgetSize];

const COLUMN_SPAN_CLASS = {
  1: "",
  2: "@xl/home:col-span-2",
  4: "@xl/home:col-span-2 @4xl/home:col-span-4",
} satisfies Record<SizeCells["columns"], string>;

const ROW_SPAN_CLASS = { 1: "", 2: "row-span-2" } satisfies Record<SizeCells["rows"], string>;

function spanClassName(size: HomeWidgetSize) {
  const { columns, rows } = HOME_WIDGET_SIZES[size];
  return cn("min-w-0", COLUMN_SPAN_CLASS[columns], ROW_SPAN_CLASS[rows]);
}

export function HomeWidgetGrid({ layout }: { readonly layout: HomeLayout }) {
  const m = useMessages();
  return (
    <ul className={GRID_CLASS}>
      {layout.map(({ id, size }) => {
        const view = HOME_WIDGET_VIEWS[id];
        const titleId = `home-widget-${id}`;
        return (
          <li key={id} className={spanClassName(size)}>
            <HomeWidgetCard.Root aria-labelledby={titleId}>
              <HomeWidgetCard.Header>
                <HomeWidgetCard.Title id={titleId} icon={view.Icon}>
                  {m(HOME_WIDGETS[id].label)}
                </HomeWidgetCard.Title>
                <view.Count />
              </HomeWidgetCard.Header>
              <HomeWidgetCard.Body>
                <view.Body />
              </HomeWidgetCard.Body>
            </HomeWidgetCard.Root>
          </li>
        );
      })}
    </ul>
  );
}

function EditableHomeWidget({
  placement,
  index,
  count,
  onResize,
  onMove,
  onRemove,
}: {
  readonly placement: HomeWidgetPlacement;
  readonly index: number;
  readonly count: number;
  readonly onResize: (size: HomeWidgetSize) => void;
  readonly onMove: (steps: number) => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { setNodeRef, setActivatorNodeRef, listeners, isDragging } = useSortable({
    id: placement.id,
  });
  const view = HOME_WIDGET_VIEWS[placement.id];
  const name = m(HOME_WIDGETS[placement.id].label);
  return (
    <li ref={setNodeRef} className={cn(spanClassName(placement.size), isDragging && "opacity-40")}>
      <HomeWidgetCard.Root aria-label={name} className="border-dashed">
        <HomeWidgetCard.Header className="justify-end gap-x-1 px-1.5">
          <span
            ref={setActivatorNodeRef}
            {...listeners}
            className="flex h-9 min-w-40 flex-1 cursor-grab touch-none items-center gap-2 px-1.5 select-none active:cursor-grabbing"
          >
            <GripVerticalIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-sm font-medium">{name}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <Menu>
              <MenuTrigger
                render={<Button size="xs" variant="outline" aria-label={gt`${{ name }} size`} />}
              >
                {m(HOME_WIDGET_SIZES[placement.size].label)}
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuRadioGroup
                  value={placement.size}
                  onValueChange={(value) => {
                    const size = HOME_WIDGET_SIZE_IDS.find((candidate) => candidate === value);
                    if (size !== undefined) onResize(size);
                  }}
                >
                  {HOME_WIDGET_SIZE_IDS.map((size) => (
                    <MenuRadioItem key={size} value={size} closeOnClick>
                      <span className="flex items-center">
                        {m(HOME_WIDGET_SIZES[size].label)}
                        <MenuItemDetail>
                          {HOME_WIDGET_SIZES[size].columns} × {HOME_WIDGET_SIZES[size].rows}
                        </MenuItemDetail>
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-disabled={index === 0}
              aria-label={gt`Move ${{ name }} earlier`}
              onClick={index === 0 ? undefined : () => onMove(-1)}
            >
              <ArrowLeftIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-disabled={index === count - 1}
              aria-label={gt`Move ${{ name }} later`}
              onClick={index === count - 1 ? undefined : () => onMove(1)}
            >
              <ArrowRightIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Remove ${{ name }}`}
              onClick={onRemove}
            >
              <XIcon />
            </Button>
          </div>
        </HomeWidgetCard.Header>
        <HomeWidgetCard.Body inert className="opacity-60">
          <view.Body />
        </HomeWidgetCard.Body>
      </HomeWidgetCard.Root>
    </li>
  );
}

// The grid reflows as a widget is dragged, so dnd-kit's own displacement would move items twice.
const reflowOnly: SortingStrategy = () => null;

export function HomeWidgetEditor({
  layout,
  onLayoutChange,
}: {
  readonly layout: HomeLayout;
  readonly onLayoutChange: (layout: HomeLayout) => void;
}) {
  const m = useMessages();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const [drag, setDrag] = useState<{
    readonly id: HomeWidgetId;
    readonly layout: HomeLayout;
  } | null>(null);
  const reflowedAt = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const shown = drag?.layout ?? layout;

  const handleDragStart = ({ active }: DragStartEvent) => {
    const placement = layout.find((candidate) => candidate.id === active.id);
    if (placement) setDrag({ id: placement.id, layout });
  };
  const handleDragOver = ({ active, over, delta }: DragOverEvent) => {
    if (drag === null || over === null || over.id === active.id) return;
    // A reflow can slide another widget under a pointer that has not moved; only a move reorders.
    const last = reflowedAt.current;
    if (last !== null && last.x === delta.x && last.y === delta.y) return;
    const index = drag.layout.findIndex((placement) => placement.id === over.id);
    if (index === -1) return;
    reflowedAt.current = delta;
    setDrag({ id: drag.id, layout: moveHomeWidget(drag.layout, drag.id, index) });
  };
  const endDrag = (commit: boolean) => {
    if (commit && drag !== null && drag.layout !== layout) onLayoutChange(drag.layout);
    reflowedAt.current = null;
    setDrag(null);
  };
  const DragIcon = drag ? HOME_WIDGET_VIEWS[drag.id].Icon : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={() => endDrag(true)}
      onDragCancel={() => endDrag(false)}
    >
      <SortableContext items={shown.map((placement) => placement.id)} strategy={reflowOnly}>
        <ul className={GRID_CLASS}>
          {shown.map((placement, index) => (
            <EditableHomeWidget
              key={placement.id}
              placement={placement}
              index={index}
              count={shown.length}
              onResize={(size) => onLayoutChange(resizeHomeWidget(layout, placement.id, size))}
              onMove={(steps) =>
                onLayoutChange(moveHomeWidget(layout, placement.id, index + steps))
              }
              onRemove={() => onLayoutChange(removeHomeWidget(layout, placement.id))}
            />
          ))}
        </ul>
      </SortableContext>
      <DragOverlay dropAnimation={null}>
        {drag && DragIcon ? (
          <div className="flex h-9 w-fit items-center gap-2 rounded-lg border bg-popover px-3 text-sm font-medium shadow-lg">
            <DragIcon className="size-3.5 text-muted-foreground" />
            {m(HOME_WIDGETS[drag.id].label)}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
