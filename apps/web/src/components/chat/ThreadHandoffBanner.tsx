import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  threadAwaitsAdoption,
  threadHandoffClosesComposer,
} from "@supaterm/client-runtime/state/peerLinks";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { Navigate, useNavigate } from "@tanstack/react-router";
import { msg, useGT } from "gt-react";
import { ArrowUpRightIcon, MonitorIcon, TriangleAlertIcon } from "@supaterm/icons";
import { useEffect, useState } from "react";

import { m, type MessageResolver } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useConnectedEnvironmentIds } from "~/state/environments";
import {
  canMoveThreadsAtom,
  dismissedThreadHandoffsAtom,
  openThreadHandoffDialog,
  threadHandoffEnvironment,
} from "~/state/threadHandoff";
import { useAtomCommand } from "~/state/use-atom-command";
import { useRightPanelStore } from "../../rightPanelStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

type HandoffShell = Pick<EnvironmentThreadShell, "environmentId" | "id" | "handoff"> & {
  readonly linkOrigin?: EnvironmentThreadShell["linkOrigin"];
};

export function threadHandoffSendBlockReason(
  shell: Pick<EnvironmentThreadShell, "handoff"> | null | undefined,
  resolve: MessageResolver = m,
): string | null {
  const handoff = shell?.handoff;
  if (!threadHandoffClosesComposer(handoff)) return null;
  return handoff.state === "departing"
    ? resolve(msg("Moving to {machine}", { machine: handoff.label }))
    : resolve(msg("Continues on {machine}", { machine: handoff.label }));
}

export function ThreadHandoffFollower({
  shell,
}: {
  readonly shell: HandoffShell | null | undefined;
}) {
  const connected = useConnectedEnvironmentIds();
  const handoff = shell?.handoff;
  const viaEnvironmentId = shell?.environmentId;
  const sourceId = shell?.id;
  const moved = handoff?.state === "departed" ? handoff : null;
  const direct = moved !== null && connected.includes(moved.environmentId);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- open the destination through its peer link when the server finishes moving the current thread
  useEffect(() => {
    if (moved && !direct && viaEnvironmentId && sourceId) {
      useRightPanelStore.getState().openLinkedThread(scopeThreadRef(viaEnvironmentId, sourceId), {
        viaEnvironmentId,
        environmentId: moved.environmentId,
        threadId: moved.threadId,
        label: moved.label,
        title: null,
        autoConnect: true,
      });
    }
  }, [moved, direct, viaEnvironmentId, sourceId]);
  return moved && direct ? (
    <Navigate
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(scopeThreadRef(moved.environmentId, moved.threadId))}
      replace
    />
  ) : null;
}

export function useThreadHandoffBannerItem(
  shell: HandoffShell | null | undefined,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const navigate = useNavigate();
  const cancel = useAtomCommand(threadHandoffEnvironment.cancel, { reportFailure: false });
  const adopt = useAtomCommand(threadHandoffEnvironment.adopt, { reportFailure: false });
  const [adopting, setAdopting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const connected = useConnectedEnvironmentIds();
  const dismissed = useAtomValue(dismissedThreadHandoffsAtom);
  const canMove = useAtomValue(canMoveThreadsAtom(shell?.environmentId ?? null));
  const canAdopt = useAtomValue(
    threadHandoffEnvironment.adopt.permissionAtom(shell?.environmentId ?? null),
  );
  const handoff = shell?.handoff ?? null;
  if (shell != null && handoff === null && threadAwaitsAdoption(shell)) {
    const origin = shell.linkOrigin?.label ?? "";
    return {
      id: `thread-handoff:${shell.id}:adopt`,
      variant: "info",
      icon: <MonitorIcon />,
      title: gt("This thread was moved here over a limited link"),
      description: gt(
        "Its agent can change only what {origin} started here and cannot use this machine's links, until you make it a normal thread.",
        { origin },
      ),
      ...(canAdopt
        ? {
            actions: (
              <Button
                size="xs"
                variant="ghost"
                disabled={adopting}
                onClick={() => {
                  setAdopting(true);
                  void adopt({
                    environmentId: shell.environmentId,
                    input: { threadId: shell.id },
                  }).then((result) => {
                    setAdopting(false);
                    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
                    const error = squashAtomCommandFailure(result);
                    toastManager.add(
                      stackedThreadToast({
                        type: "error",
                        title: gt("Could not make it a normal thread"),
                        ...(error instanceof Error ? { description: error.message } : {}),
                      }),
                    );
                  });
                }}
              >
                {gt("Make it a normal thread")}
              </Button>
            ),
          }
        : {}),
    };
  }
  if (shell == null || handoff === null) return null;
  const id = `thread-handoff:${shell.id}:${handoff.handoffId}:${handoff.state}`;
  const icon = <MonitorIcon />;
  const machine = handoff.label;
  switch (handoff.state) {
    case "pending":
      return {
        id,
        variant: "info",
        icon,
        title: gt("Moving to {machine} when this turn ends", { machine }),
        description: gt("Sending a message keeps it here instead."),
        actions: (
          <Button
            size="xs"
            variant="ghost"
            disabled={cancelling || !canMove}
            onClick={() => {
              setCancelling(true);
              void cancel({
                environmentId: shell.environmentId,
                input: { threadId: shell.id },
              }).then((result) => {
                setCancelling(false);
                if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
                const error = squashAtomCommandFailure(result);
                toastManager.add(
                  stackedThreadToast({
                    type: "error",
                    title: gt("Could not cancel the move"),
                    ...(error instanceof Error ? { description: error.message } : {}),
                  }),
                );
              });
            }}
          >
            {gt("Keep it here")}
          </Button>
        ),
      };
    case "departing":
      return { id, variant: "info", icon, title: gt("Moving to {machine}…", { machine }) };
    case "departed": {
      const there = scopeThreadRef(handoff.environmentId, handoff.threadId);
      return {
        id,
        variant: "info",
        icon,
        title: gt("This thread continues on {machine}", { machine }),
        description: gt("This copy is read-only."),
        actions: (
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              void (connected.includes(handoff.environmentId)
                ? navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(there),
                  })
                : useRightPanelStore
                    .getState()
                    .openLinkedThread(scopeThreadRef(shell.environmentId, shell.id), {
                      viaEnvironmentId: shell.environmentId,
                      ...there,
                      label: handoff.label,
                      title: null,
                      autoConnect: true,
                    }))
            }
          >
            {gt("Open on {machine}", { machine })}
            <ArrowUpRightIcon />
          </Button>
        ),
      };
    }
    case "failed":
      if (dismissed.has(handoff.handoffId)) return null;
      return {
        id,
        variant: "error",
        icon: <TriangleAlertIcon />,
        title: gt("Could not move to {machine}", { machine }),
        description: handoff.lastError,
        ...(canMove
          ? {
              actions: (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    openThreadHandoffDialog(scopeThreadRef(shell.environmentId, shell.id))
                  }
                >
                  {gt("Try again")}
                </Button>
              ),
            }
          : {}),
        dismissLabel: gt("Dismiss"),
        onDismiss: () =>
          appAtomRegistry.set(
            dismissedThreadHandoffsAtom,
            new Set([...dismissed, handoff.handoffId]),
          ),
      };
  }
}
