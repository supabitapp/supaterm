import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { ThreadStructure } from "@supaterm/client-runtime/state/shell";
import {
  pendingMergeBackMessage,
  resolvePendingMergeBackSourceId,
} from "@supaterm/client-runtime/state/thread-workflows";
import type { EnvironmentId } from "@supaterm/contracts";
import { MessagesSquareIcon } from "@supaterm/icons";
import { useMessages } from "gt-react";

import { useQuietThreadShellSelector } from "../../state/entities";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

export function usePendingMergeBackBannerItem(
  environmentId: EnvironmentId,
  projection: ThreadStructure | null,
): ComposerBannerStackItem | null {
  const m = useMessages();
  const sourceId = resolvePendingMergeBackSourceId(projection);
  const title = useQuietThreadShellSelector(
    sourceId === null ? null : scopeThreadRef(environmentId, sourceId),
    (shell) => shell?.title ?? null,
  );
  if (sourceId === null) return null;
  return {
    id: "pending-merge-back",
    variant: "info",
    icon: <MessagesSquareIcon />,
    title: pendingMergeBackMessage(title, m),
  };
}
