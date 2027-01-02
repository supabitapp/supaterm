import { citationFromViewedThread } from "@supaterm/client-runtime/citation-source";
import type { AssistantCitation } from "@supaterm/contracts/assistantCitations";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails } from "../../state/threads";

/** Where a quote shown in `threadRef` opens: in that thread when it holds the reply, as a fork does. */
export const viewedCitation = (citation: AssistantCitation, threadRef: ScopedThreadRef | null) =>
  citationFromViewedThread(
    citation,
    threadRef,
    threadRef === null
      ? []
      : (appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(threadRef))?.projection
          .visibleTurnItems ?? []),
  );
