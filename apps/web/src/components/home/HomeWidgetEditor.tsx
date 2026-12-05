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
  PlusIcon,
  XIcon,
} from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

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
import { HomeWidgetBody } from "./HomeWidgetBody";
import { HomeWidgetCard } from "./HomeWidgetCard";
import { HOME_GRID_CLASS, homeWidgetSpanClassName } from "./HomeWidgetGrid";
import { HOME_WIDGET_VIEWS } from "./homeWidgetViews";

/** The pressed button's item is about to leave its list; its neighbor's button takes focus. */
function focusNeighbor(button: HTMLElement) {
  const item = button.closest("li");
  const neighbor = item?.nextElementSibling ?? item?.previousElementSibling;
  neighbor?.querySelector<HTMLElement>("[data-home-leaves-list]")?.focus();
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
  const { setNodeRef, setActivatorNodeRef, listeners, isDragging, isOver } = useSortable({
    id: placement.id,
  });
  const name = m(HOME_WIDGETS[placement.id].label);
  return (
    <li
      ref={setNodeRef}
      className={cn(homeWidgetSpanClassName(placement.size), isDragging && "opacity-40")}
    >
      <HomeWidgetCard.Root
        aria-label={name}
        className={isOver && !isDragging ? "border-ring ring-2 ring-ring/40" : "border-dashed"}
      >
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
              data-home-leaves-list=""
              onClick={(event) => {
                focusNeighbor(event.currentTarget);
                onRemove();
              }}
            >
              <XIcon />
            </Button>
          </div>
        </HomeWidgetCard.Header>
        <HomeWidgetCard.Body inert className="opacity-60">
          <HomeWidgetBody id={placement.id} />
        </HomeWidgetCard.Body>
      </HomeWidgetCard.Root>
    </li>
  );
}

// Widgets differ in size, so dnd-kit's displacement preview would put them where the grid
// never does. The drop target is outlined instead and the grid reflows on drop.
const noDisplacement: SortingStrategy = () => null;

export function HomeWidgetEditor({
  layout,
  onLayoutChange,
}: {
  readonly layout: HomeLayout;
  readonly onLayoutChange: (layout: HomeLayout) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const [dragging, setDragging] = useState<HomeWidgetId | null>(null);
  const available = availableHomeWidgets(layout);
  const DragIcon = dragging ? HOME_WIDGET_VIEWS[dragging].Icon : null;

  const handleDragStart = ({ active }: DragStartEvent) => {
    setDragging(layout.find((placement) => placement.id === active.id)?.id ?? null);
  };
  const handleDragEnd = ({ over }: DragEndEvent) => {
    setDragging(null);
    const index = layout.findIndex((placement) => placement.id === over?.id);
    if (dragging !== null && index !== -1 && over?.id !== dragging) {
      onLayoutChange(moveHomeWidget(layout, dragging, index));
    }
  };

  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setDragging(null)}
      >
        <SortableContext items={layout.map((placement) => placement.id)} strategy={noDisplacement}>
          <ul className={HOME_GRID_CLASS}>
            {layout.map((placement, index) => (
              <EditableHomeWidget
                key={placement.id}
                placement={placement}
                index={index}
                count={layout.length}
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
          {dragging && DragIcon ? (
            <div className="flex h-9 w-fit items-center gap-2 rounded-lg border bg-popover px-3 text-sm font-medium shadow-lg">
              <DragIcon className="size-3.5 text-muted-foreground" />
              {m(HOME_WIDGETS[dragging].label)}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      <section aria-labelledby="home-available-widgets" className="flex flex-col gap-2">
        <h2 id="home-available-widgets" className="text-sm font-medium">
          <T>Available widgets</T>
        </h2>
        {available.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <T>Every widget is on Home. A widget you remove waits here.</T>
          </p>
        ) : (
          <ul className="grid gap-2 @xl/home:grid-cols-2">
            {available.map((id) => {
              const { Icon } = HOME_WIDGET_VIEWS[id];
              const name = m(HOME_WIDGETS[id].label);
              return (
                <li
                  key={id}
                  className="flex items-center gap-3 rounded-xl border border-dashed border-border/60 py-2.5 pr-2.5 pl-3"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{name}</p>
                    <p className="text-xs text-muted-foreground">
                      {m(HOME_WIDGETS[id].description)}
                    </p>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={gt`Add ${{ name }} to Home`}
                    data-home-leaves-list=""
                    onClick={(event) => {
                      focusNeighbor(event.currentTarget);
                      onLayoutChange(addHomeWidget(layout, id));
                    }}
                  >
                    <PlusIcon />
                    <T context="verb, adds a widget">Add</T>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
