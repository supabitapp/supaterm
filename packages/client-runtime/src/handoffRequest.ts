import * as DateTime from "effect/DateTime";
import type { ThreadHandoffOption } from "@supaterm/contracts/rpc";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";
import type { AuthMcpClientAccess } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@supaterm/contracts/orchestrationV2";

import type { LinkableMachine } from "./linkRequest.ts";
import type { EnvironmentProject } from "./state/models.ts";

export type HandoffRequestItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "handoff_request" }
>;

export type HandoffRequestDisplay =
  | { readonly kind: "pending" }
  | { readonly kind: "pending-elsewhere"; readonly label: string }
  | { readonly kind: "answered"; readonly accepted: boolean; readonly label: string };

export type HandoffRequestState =
  | { readonly kind: "pending" }
  | { readonly kind: "pending-elsewhere" }
  | { readonly kind: "answered"; readonly outcome: "accepted" | "declined" | "closed" };

export function handoffRequestState(
  item: Pick<HandoffRequestItem, "handoffStatus">,
  visibility: "local" | "inherited" | "synthetic",
): HandoffRequestState {
  switch (item.handoffStatus) {
    case "pending":
      return visibility === "local" ? { kind: "pending" } : { kind: "pending-elsewhere" };
    case "accepted":
      return { kind: "answered", outcome: "accepted" };
    case "declined":
      return { kind: "answered", outcome: "declined" };
    case "cancelled":
      return { kind: "answered", outcome: "closed" };
  }
}

export function handoffRequestDisplay(
  item: Pick<HandoffRequestItem, "handoffStatus" | "acceptedLabel">,
  visibility: "local" | "inherited" | "synthetic",
  resolve: M = mSource,
): HandoffRequestDisplay {
  const state = handoffRequestState(item, visibility);
  switch (state.kind) {
    case "pending":
      return state;
    case "pending-elsewhere":
      return { kind: "pending-elsewhere", label: resolve(msg("Waiting in the original thread")) };
    case "answered":
      switch (state.outcome) {
        case "accepted":
          return {
            kind: "answered",
            accepted: true,
            label:
              item.acceptedLabel === undefined
                ? resolve(msg("Accepted"))
                : resolve(msg`Accepted for ${{ machine: item.acceptedLabel }}`),
          };
        case "declined":
          return { kind: "answered", accepted: false, label: resolve(msg("Declined")) };
        case "closed":
          return { kind: "answered", accepted: false, label: resolve(msg("Closed")) };
      }
  }
}

export const HANDOFF_LINK_DEFAULT_ACCESS: AuthMcpClientAccess = "approval-required";

export const handoffLinkCandidates = (
  machines: ReadonlyArray<LinkableMachine>,
): ReadonlyArray<LinkableMachine> =>
  machines.filter((machine) => !machine.linked && machine.connected && machine.urls.length > 0);

export const sameHandoffLink = (
  chosen: ThreadHandoffOption | undefined,
  remembered: ThreadHandoffOption | undefined,
) =>
  chosen?.rememberLink !== undefined &&
  remembered?.rememberLink !== undefined &&
  chosen.environmentId === remembered.environmentId &&
  DateTime.Equivalence(chosen.rememberLink, remembered.rememberLink);

export const handoffRequestTarget = <
  Option extends {
    readonly environmentId: EnvironmentId;
    readonly reason: string | null;
    readonly projectSelectionRequired?: boolean;
  },
>(
  options: ReadonlyArray<Option>,
  wanted: EnvironmentId | null | undefined,
): Option | undefined =>
  options.find(
    (option) =>
      option.environmentId === wanted &&
      (option.reason === null || option.projectSelectionRequired),
  );

/** Projects there that can receive a Git checkout. The No project folder is not a repository. */
export const handoffTargetProjects = (
  projects: ReadonlyArray<EnvironmentProject>,
  targetId: EnvironmentId | undefined,
): ReadonlyArray<EnvironmentProject> =>
  projects.filter((project) => project.environmentId === targetId && !project.isScratch);
