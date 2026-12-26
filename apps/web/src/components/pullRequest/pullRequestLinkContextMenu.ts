import { messageDestination } from "../chat/referenceDrag";
import type { ContextMenuItem, ContextMenuSource } from "@supaterm/contracts/ipc";
import {
  type SourceControlDefinition,
  UNKNOWN_SOURCE_CONTROL_CLIENT,
} from "@supaterm/client-runtime/source-control-clients";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { readLocalApi } from "~/localApi";

import { toastManager } from "../ui/toast";
import { msg, type M, mSource, getMessages } from "gt-react";
import { type MessageResolver } from "~/i18n/messages";

export type PullRequestLinkContextMenuAction =
  | "add-to-message"
  | "copy-link"
  | "open-external"
  | "show-linked";

export const openOnHostLabel = (
  host: SourceControlDefinition,
  number?: number,
  resolve: MessageResolver = mSource,
): string => {
  if (host === UNKNOWN_SOURCE_CONTROL_CLIENT) {
    return number === undefined
      ? resolve(msg("Open on host"))
      : resolve(msg`Open #${{ number }} on host`);
  }
  return number === undefined
    ? resolve(msg`Open on ${{ host: host.label }}`)
    : resolve(msg`Open #${{ number }} on ${{ host: host.label }}`);
};

function pullRequestLinkContextMenuItems({
  host,
  number,
  showLinked,
  m,
}: {
  readonly host: SourceControlDefinition;
  readonly number: number | undefined;
  readonly showLinked: boolean;
  readonly m: M;
}): readonly ContextMenuItem<PullRequestLinkContextMenuAction>[] {
  const items: ContextMenuItem<PullRequestLinkContextMenuAction>[] = [
    {
      id: "copy-link",
      label: number === undefined ? m(msg("Copy link")) : m(msg`Copy link to #${{ number }}`),
      icon: "copy",
    },
    { id: "open-external", label: openOnHostLabel(host, number, m) },
  ];
  if (showLinked) {
    items.push({
      id: "show-linked",
      label: m(msg("Show linked pull requests")),
      separatorBefore: true,
    });
  }
  return items;
}

export async function showPullRequestLinkContextMenu({
  origin,
  url,
  host,
  position,
  source,
  number,
  onShowLinked,
}: {
  readonly origin?: Element;
  readonly url: string;
  readonly host: SourceControlDefinition;
  readonly position: { readonly x: number; readonly y: number };
  readonly source: ContextMenuSource;
  /** Names the pull request in the labels, for triggers that do not show which one they mean. */
  readonly number?: number | undefined;
  readonly onShowLinked?: (() => void) | undefined;
}): Promise<void> {
  const destination = origin && messageDestination(origin);
  const m = await getMessages();
  const api = readLocalApi();
  if (!api) return;
  const items = pullRequestLinkContextMenuItems({
    host,
    number,
    showLinked: onShowLinked !== undefined,
    m,
  });
  let action: PullRequestLinkContextMenuAction | null = null;
  try {
    action = await api.contextMenu.show(
      [
        ...items,
        ...(destination
          ? [
              {
                id: "add-to-message",
                label: m(msg("Add to message")),
                ...(destination.title ? { detail: destination.title } : {}),
              } as const,
            ]
          : []),
      ],
      position,
      source,
    );
  } catch {
    return;
  }
  if (action === "add-to-message") {
    destination?.add({ type: "link", url, title: number ? `#${number}` : "" });
    return;
  }
  if (action === "show-linked") {
    onShowLinked?.();
    return;
  }
  try {
    if (action === "copy-link")
      await writeTextToClipboard(url, {
        target: "link",
        unavailableMessage: msg("Clipboard API is unavailable while copying link."),
        failureMessage: msg("Failed to copy link to the clipboard."),
      });
    else if (action === "open-external") await api.shell.openExternal(url);
  } catch {
    toastManager.add({
      type: "error",
      title:
        action === "copy-link"
          ? m(msg("Could not copy the link"))
          : m(msg("Could not open the link")),
    });
  }
}
