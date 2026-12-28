import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { isOrchestrationV2RunInterruptible } from "@supaterm/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import {
  ChevronRightIcon,
  InfoIcon,
  MonitorIcon,
  PackageIcon,
  RotateCwIcon,
  ServerIcon,
  TriangleAlertIcon,
} from "@supaterm/icons";
import { Fragment, type ReactNode, type RefObject, useRef } from "react";

import { cn } from "~/lib/utils";
import { environmentThreadShells } from "~/state/threads";
import { AppIcon } from "../BootCard";
import { Alert, AlertDescription } from "../ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { ServerUpdateErrorText } from "../ServerUpdateAction";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { MiddleTruncate } from "../ui/middle-truncate";
import { ScrollArea } from "../ui/scroll-area";
import type { RestartingMachine, UpdateEverythingRow } from "./updateEverything.logic";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react";

const runningThreadCountAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) =>
    environmentIds
      .split("\n")
      .filter((id) => id !== "")
      .reduce(
        (count, id) =>
          count +
          get(environmentThreadShells.environmentThreadsAtom(EnvironmentId.make(id))).filter(
            (thread) => isOrchestrationV2RunInterruptible(thread.status),
          ).length,
        0,
      ),
  ).pipe(Atom.withLabel(`update-everything-running-threads:${environmentIds}`)),
);

interface UpdateEverythingDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly version: string | null;
  /** `version` is where servers move to; this app has no update in this run. */
  readonly serversOnly?: boolean;
  readonly providerCount: number;
  readonly rows: ReadonlyArray<UpdateEverythingRow>;
  readonly restarts: ReadonlyArray<RestartingMachine>;
  readonly onConfirm: () => void;
  /** Overrides the "Update N machines?" title, for an update-track switch. */
  readonly title?: string;
  readonly confirmLabel?: string;
  readonly notes?: ReadonlyArray<string>;
  readonly releaseNotes?: ReactNode;
  /** Shown in place of running-thread counts; disables the confirm button. */
  readonly disabledReason?: string | null;
  /** The confirmed work is starting; it cannot be cancelled from here. */
  readonly busy?: boolean;
  /** Machines are still looking for provider updates, so more rows can appear. */
  readonly checking?: boolean;
}

type UpdateEverythingDialogContentProps = Omit<
  UpdateEverythingDialogProps,
  "open" | "onOpenChange"
> & {
  readonly cancelRef: RefObject<HTMLButtonElement | null>;
};

export function UpdateEverythingDialog({
  open,
  onOpenChange,
  ...content
}: UpdateEverythingDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {/* Refocusing the trigger after a pointer close shows its focus ring and opens its tooltip. */}
      <AlertDialogPopup
        initialFocus={cancelRef}
        finalFocus={(closeType) => closeType === "keyboard"}
      >
        <UpdateEverythingDialogContent {...content} cancelRef={cancelRef} />
      </AlertDialogPopup>
    </AlertDialog>
  );
}

const APP_UPDATES = {
  "this-app": { label: msg("This app"), Icon: MonitorIcon },
  server: { label: msg("Server"), Icon: ServerIcon },
  "desktop-app": { label: msg("Desktop app"), Icon: MonitorIcon },
} as const;

function UpdateEverythingDialogContent({
  version,
  serversOnly = false,
  providerCount,
  rows,
  restarts,
  onConfirm,
  cancelRef,
  title,
  confirmLabel,
  notes = [],
  releaseNotes = null,
  disabledReason = null,
  busy = false,
  checking = false,
}: UpdateEverythingDialogContentProps) {
  const gt = useGT();
  const stopped = useAtomValue(
    runningThreadCountAtom(
      restarts
        .filter((machine) => !machine.continuesThreads)
        .map((machine) => machine.environmentId)
        .join("\n"),
    ),
  );
  const continuing = useAtomValue(
    runningThreadCountAtom(
      restarts
        .filter((machine) => machine.continuesThreads)
        .map((machine) => machine.environmentId)
        .join("\n"),
    ),
  );
  const restarting = new Map(restarts.map((machine) => [machine.environmentId, machine]));
  const updating = rows.filter((row) => row.app !== null || row.providers.length > 0);
  const skipped = rows.filter((row) => row.skipped !== null);
  const hasNothingToUpdate = title === undefined && updating.length === 0;
  const informational = disabledReason !== null && updating.length === 0;
  const hasBody =
    notes.length > 0 || updating.length > 0 || skipped.length > 0 || releaseNotes !== null;

  return (
    <>
      <AlertDialogHeader className="shrink-0">
        <div className="flex items-center gap-3.5 text-start">
          {version !== null && !hasNothingToUpdate ? (
            <AppIcon className="size-11 max-[360px]:hidden" />
          ) : null}
          <div className="flex min-w-0 flex-col gap-0.5">
            <AlertDialogTitle>
              {title ??
                (updating.length === 0
                  ? checking
                    ? gt`Checking for updates…`
                    : skipped.length > 0
                      ? gt`Nothing to update`
                      : gt`Up to date`
                  : gt`${plural(
                      { count: updating.length },
                      {
                        one: part`Update ${{ count: updating.length }} machine?`,
                        other: part`Update ${{ count: updating.length }} machines?`,
                      },
                    )}`)}
            </AlertDialogTitle>
            {!hasNothingToUpdate && (version !== null || providerCount > 0) ? (
              <AlertDialogDescription>
                {version === null ? null : serversOnly ? (
                  // Servers move to this app's version, which is not always the newest release.
                  <T>
                    Servers to{" "}
                    <span className="font-mono text-xs">
                      <Var>{version}</Var>
                    </span>
                  </T>
                ) : (
                  <>
                    Supaterm <span className="font-mono text-xs">{version}</span>
                  </>
                )}
                {providerCount > 0 ? (
                  <span className="max-sm:block sm:inline-block">
                    {version !== null ? (
                      <span className="mx-1.5 max-sm:hidden" aria-hidden>
                        ·
                      </span>
                    ) : null}
                    {gt`${plural({ count: providerCount }, { one: part`${{ count: providerCount }} provider update`, other: part`${{ count: providerCount }} provider updates` })}`}
                  </span>
                ) : null}
              </AlertDialogDescription>
            ) : null}
          </div>
        </div>
      </AlertDialogHeader>
      {hasBody ? (
        <ScrollArea scrollFade>
          <div className="flex flex-col gap-3 px-6 pb-4">
            {notes.map((note) => (
              <p key={note} className="text-muted-foreground text-sm wrap-anywhere">
                {note}
              </p>
            ))}
            {updating.length > 0 ? (
              <ul className="divide-y divide-border/70 rounded-xl border bg-muted/25">
                {updating.map((row) => (
                  <MachineUpdate
                    key={row.environmentId ?? "this-app"}
                    row={row}
                    restart={
                      row.environmentId === null ? undefined : restarting.get(row.environmentId)
                    }
                  />
                ))}
              </ul>
            ) : null}
            {skipped.length > 0 ? (
              <Collapsible>
                <CollapsibleTrigger className="flex items-center gap-1 text-muted-foreground text-xs hover:text-foreground data-panel-open:[&_svg]:rotate-90">
                  <ChevronRightIcon className="size-3.5 transition-transform" aria-hidden />
                  {gt`${plural(
                    { count: skipped.length },
                    {
                      one: part`${{ count: skipped.length }} skipped`,
                      other: part`${{ count: skipped.length }} skipped`,
                    },
                  )}`}
                </CollapsibleTrigger>
                <CollapsiblePanel>
                  <div className="grid grid-cols-[minmax(0,max-content)_1fr] gap-x-3 gap-y-0.5 pt-1.5 ps-4.5 text-muted-foreground text-xs">
                    {skipped.map((row) => (
                      <Fragment key={row.environmentId ?? "this-app"}>
                        <span className="max-w-32 min-w-0">
                          <MiddleTruncate value={row.label} />
                        </span>
                        <span className="wrap-anywhere">
                          <ServerUpdateErrorText message={row.skipped ?? ""} />
                        </span>
                      </Fragment>
                    ))}
                  </div>
                </CollapsiblePanel>
              </Collapsible>
            ) : null}
            {releaseNotes}
          </div>
        </ScrollArea>
      ) : null}
      {disabledReason !== null || stopped > 0 ? (
        <div className="shrink-0 px-6 pb-4">
          <Alert
            variant={informational ? "default" : "warning"}
            size="compact"
            controlAlignment="first-line"
            role="status"
          >
            {informational ? <InfoIcon aria-hidden /> : <TriangleAlertIcon aria-hidden />}
            <AlertDescription>
              {disabledReason ?? <ThreadInterruption stopped={stopped} continuing={continuing} />}
            </AlertDescription>
          </Alert>
        </div>
      ) : continuing > 0 ? (
        <div
          role="status"
          className="flex shrink-0 items-start gap-2 px-8 pb-4 text-xs leading-5 text-muted-foreground"
        >
          <RotateCwIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {gt`${plural({ count: continuing }, { one: part`${{ count: continuing }} running thread is set to resume automatically after the restart.`, other: part`${{ count: continuing }} running threads are set to resume automatically after the restart.` })}`}
        </div>
      ) : null}
      <AlertDialogFooter variant="bare">
        {checking && !hasNothingToUpdate ? (
          <span
            role="status"
            className="self-center text-xs text-muted-foreground max-sm:order-1 sm:me-auto"
          >{gt`Checking for more…`}</span>
        ) : null}
        <AlertDialogClose ref={cancelRef} render={<Button variant="ghost" disabled={busy} />}>
          <T>Cancel</T>
        </AlertDialogClose>
        <Button
          disabled={disabledReason !== null || busy || hasNothingToUpdate}
          onClick={onConfirm}
        >
          {confirmLabel ?? gt({ context: "verb, confirms the update" })`Update`}
        </Button>
      </AlertDialogFooter>
    </>
  );
}

function ThreadInterruption({ stopped, continuing }: { stopped: number; continuing: number }) {
  const gt = useGT();
  const running = stopped + continuing;
  const interrupted = gt`${plural({ count: running }, { one: part`${{ count: running }} running thread will be interrupted.`, other: part`${{ count: running }} running threads will be interrupted.` })}`;
  if (continuing === 0) return interrupted;
  const resumable = gt`${plural({ count: continuing }, { one: part`${{ count: continuing }} is set to resume automatically.`, other: part`${{ count: continuing }} are set to resume automatically.` })}`;
  return `${interrupted} ${resumable}`;
}

function MachineUpdate({
  row,
  restart,
}: {
  row: UpdateEverythingRow;
  restart: RestartingMachine | undefined;
}) {
  const m = useMessages();
  const gt = useGT();
  const app = row.app === null ? null : APP_UPDATES[row.app];
  const Icon = app?.Icon ?? PackageIcon;
  const details = [
    app !== null && row.environmentId !== null ? m(app.label) : null,
    row.app === "this-app" ? gt`restarts last` : null,
    app === null && row.skipped !== null ? gt`Supaterm (skipped)` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-popover text-muted-foreground shadow-xs max-[360px]:hidden">
        <Icon className="size-4.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex text-sm font-medium">
          <span className="sr-only">{row.label}</span>
          <MiddleTruncate value={row.label} aria-hidden />
        </div>
        <div className="wrap-anywhere text-xs leading-4.5 text-muted-foreground">
          {details}
          {row.providers.length > 0 ? (
            <>
              {details ? " · " : null}
              <span className="sr-only">
                <T>Providers</T>{" "}
              </span>
              {row.providers.map((provider, index) => (
                <Fragment key={provider}>
                  {index > 0 ? ", " : null}
                  <span className="inline-block max-w-full">{provider}</span>
                </Fragment>
              ))}
            </>
          ) : null}
        </div>
      </div>
      {restart ? <RunningThreads machine={restart} /> : null}
    </li>
  );
}

function RunningThreads({ machine }: { readonly machine: RestartingMachine }) {
  const count = useAtomValue(runningThreadCountAtom(machine.environmentId));
  const gt = useGT();
  return count > 0 ? (
    <span className="flex max-w-[40%] shrink-0 items-center gap-1.5 wrap-anywhere text-xs font-medium tabular-nums">
      <span
        aria-hidden
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          machine.continuesThreads ? "bg-muted-foreground" : "bg-warning",
        )}
      />
      {gt`${plural(
        { count: count },
        {
          one: part`${{ count }} running`,
          other: part`${{ count }} running`,
        },
      )}`}
    </span>
  ) : null;
}
