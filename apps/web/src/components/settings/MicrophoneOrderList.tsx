import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { T, useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon, XIcon } from "@supaterm/icons";

import { cn } from "~/lib/utils";
import { type BrowserMicrophone, updateMicrophoneOrder } from "../../speech/browserMicrophones";
import {
  type MicrophoneEntry,
  forgetMicrophone,
  isBluetoothMicrophone,
  microphoneDevice,
  microphoneEntryKey,
  moveMicrophone,
  preferredMicrophone,
} from "../../speech/microphoneOrder";
import { MicrophoneLabel, MicrophoneTip } from "../MicrophoneLabel";
import { Button } from "../ui/button";

/** The saved microphone order. Keyboard users reorder with the step buttons. */
export function MicrophoneOrderList(props: {
  readonly order: ReadonlyArray<MicrophoneEntry>;
  readonly devices: ReadonlyArray<BrowserMicrophone>;
}) {
  const gt = useGT();
  const { order, devices } = props;
  const keys = order.map(microphoneEntryKey);
  const preferred = preferredMicrophone(order, devices);
  const inUse = microphoneEntryKey(preferred);
  // Device ids stay hidden until microphone permission, so connection is unknown before it.
  const devicesKnown = devices.some((device) => device.deviceId);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const move = (key: string, steps: number) =>
    updateMicrophoneOrder((current) => moveMicrophone(current, key, steps));
  const handleDragEnd = (event: DragEndEvent) => {
    if (event.over === null || event.active.id === event.over.id) return;
    const from = keys.indexOf(String(event.active.id));
    const to = keys.indexOf(String(event.over.id));
    if (from !== -1 && to !== -1) move(String(event.active.id), to - from);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={keys} strategy={verticalListSortingStrategy}>
        <ol
          aria-label={gt`Microphones, preferred first`}
          className="divide-y divide-border/60 rounded-lg border border-border/60"
        >
          {order.map((entry, index) => {
            const key = microphoneEntryKey(entry);
            const device = microphoneDevice(entry, devices);
            return (
              <MicrophoneRow
                key={key}
                id={key}
                name={
                  entry.kind === "default"
                    ? gt`System default`
                    : entry.label || device?.label || gt`Saved microphone`
                }
                bluetooth={isBluetoothMicrophone(
                  device?.label || (entry.kind === "device" ? entry.label : undefined),
                )}
                position={index + 1}
                count={order.length}
                inUse={key === inUse}
                notConnected={entry.kind === "device" && devicesKnown && !device}
                onMove={(steps) => move(key, steps)}
                onForget={
                  entry.kind === "device"
                    ? () => updateMicrophoneOrder((current) => forgetMicrophone(current, key))
                    : undefined
                }
              />
            );
          })}
        </ol>
        {isBluetoothMicrophone(microphoneDevice(preferred, devices)?.label) && <MicrophoneTip />}
      </SortableContext>
    </DndContext>
  );
}

function MicrophoneRow(props: {
  readonly id: string;
  readonly name: string;
  readonly bluetooth: boolean;
  readonly position: number;
  readonly count: number;
  readonly inUse: boolean;
  readonly notConnected: boolean;
  readonly onMove: (steps: number) => void;
  readonly onForget: (() => void) | undefined;
}) {
  const gt = useGT();
  const { name } = props;
  const canReorder = props.count > 1;
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: props.id, disabled: !canReorder });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "items-center gap-x-2 ps-3 pe-1.5",
        canReorder
          ? "grid grid-cols-[1rem_minmax(0,1fr)_auto] py-1 @min-[32rem]/settings-row:grid-cols-[1rem_minmax(0,1fr)_auto_auto]"
          : "flex flex-wrap py-2",
        isDragging && "relative z-10 rounded-lg bg-background shadow-md",
      )}
    >
      {canReorder && (
        <span className="text-xs tabular-nums text-muted-foreground">{props.position}</span>
      )}
      <span className="col-span-2 text-sm leading-5 wrap-anywhere @min-[32rem]/settings-row:col-span-1">
        <MicrophoneLabel name={name} bluetooth={props.bluetooth} />
      </span>
      <span className="col-start-2 flex @min-[32rem]/settings-row:col-start-auto">
        {props.inUse ? (
          <span className="rounded-sm bg-success/12 px-1 text-2xs text-success-foreground">
            <T>In use</T>
          </span>
        ) : props.notConnected ? (
          <span className="text-2xs text-muted-foreground">
            <T>Not connected</T>
          </span>
        ) : null}
      </span>
      {canReorder && (
        <span className="flex items-center gap-0.5">
          <span
            ref={setActivatorNodeRef}
            {...listeners}
            aria-hidden
            className="hidden size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/70 hover:bg-accent hover:text-foreground active:cursor-grabbing @min-[32rem]/settings-row:flex"
          >
            <GripVerticalIcon className="size-3.5" />
          </span>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost-muted"
            disabled={props.position === 1}
            aria-label={gt`Move ${{ name }} up`}
            onClick={() => props.onMove(-1)}
          >
            <ArrowUpIcon />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost-muted"
            disabled={props.position === props.count}
            aria-label={gt`Move ${{ name }} down`}
            onClick={() => props.onMove(1)}
          >
            <ArrowDownIcon />
          </Button>
          {props.onForget ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Forget ${{ name }}`}
              onClick={props.onForget}
            >
              <XIcon />
            </Button>
          ) : (
            <span aria-hidden className="size-8 sm:size-7" />
          )}
        </span>
      )}
    </li>
  );
}
