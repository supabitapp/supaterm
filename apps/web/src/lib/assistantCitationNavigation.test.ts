import {
  ASSISTANT_CITATION_CONTEXT_LENGTH,
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  ASSISTANT_CITATION_MAX_ID_LENGTH,
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
} from "@supaterm/contracts/assistantCitations";
import { EnvironmentId, MessageId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { describe, expect, it } from "vite-plus/test";

import { findPaneByTarget, type PaneLayoutSize } from "../chatPanes/layout";
import { useChatPaneStore } from "../chatPanes/store";
import {
  assistantCitationFromLocation,
  assistantCitationNavigation,
  revealSideChatCitation,
  selectAssistantCitationHref,
  selectAssistantCitationKey,
  sideChatParentId,
} from "./assistantCitationNavigation";

const citation: AssistantCitation = {
  version: 1,
  environmentId: EnvironmentId.make("environment-one"),
  threadId: ThreadId.make("thread-one"),
  messageId: MessageId.make("assistant-one"),
  text: "first line\n\tsecond line (with a #hash & spaces) 🚀",
  start: 12,
  end: 59,
  prefix: "Before:\n",
  suffix: "\nAfter.",
};

function createCitationRouter(initialEntry = "/environment-one/thread-one") {
  const root = createRootRoute();
  const thread = createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" });
  return createRouter({
    routeTree: root.addChildren([thread]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
}

describe("assistant citation navigation", () => {
  it("preserves encoded quote whitespace through router navigation and reload", async () => {
    const router = createCitationRouter();
    await router.navigate(assistantCitationNavigation(citation, null));

    expect(assistantCitationFromLocation(router.state.location.href)).toEqual(citation);
    expect(selectAssistantCitationHref(router.state.location)).toBe(router.state.location.href);
    expect(selectAssistantCitationKey(router.state.location)).toBe(
      router.state.location.state.assistantCitationActivation,
    );
    let href = router.history.location.href;
    for (let reload = 0; reload < 3; reload++) {
      const reloaded = createCitationRouter(href);
      await reloaded.load();
      // A reload loses the activation, so the history key stands in.
      expect(selectAssistantCitationKey(reloaded.state.location)).toBe(
        reloaded.state.location.state.__TSR_key ?? null,
      );
      await reloaded.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: citation.environmentId, threadId: citation.threadId },
        hash: true,
        replace: true,
      });
      href = reloaded.history.location.href;
      expect(assistantCitationFromLocation(href)).toEqual(citation);
    }

    // Each CJK character percent-encodes to nine href characters before base64url.
    const cjk = (length: number) => "引".repeat(length);
    const longest: AssistantCitation = {
      ...citation,
      environmentId: EnvironmentId.make(cjk(ASSISTANT_CITATION_MAX_ID_LENGTH)),
      threadId: ThreadId.make(cjk(ASSISTANT_CITATION_MAX_ID_LENGTH)),
      messageId: MessageId.make(cjk(ASSISTANT_CITATION_MAX_ID_LENGTH)),
      text: cjk(ASSISTANT_CITATION_MAX_TEXT_LENGTH),
      comment: cjk(ASSISTANT_CITATION_MAX_COMMENT_LENGTH),
      end: citation.start + ASSISTANT_CITATION_MAX_TEXT_LENGTH,
      prefix: cjk(ASSISTANT_CITATION_CONTEXT_LENGTH),
      suffix: cjk(ASSISTANT_CITATION_CONTEXT_LENGTH),
    };
    await router.navigate(assistantCitationNavigation(longest, null));
    expect(assistantCitationFromLocation(router.state.location.href)).toEqual(longest);
  });

  it("opens a side chat citation on its parent thread with the side chat beside it", async () => {
    resetPanes();
    const router = createCitationRouter("/environment-one/thread-parent");
    await router.navigate(
      assistantCitationNavigation(sideChatCitation, sideChatParentId(sideChatShell)),
    );
    expect(router.state.location.pathname).toBe("/environment-one/thread-parent");
    await revealAtRoute(router);

    expect(assistantCitationFromLocation(router.state.location.href)).toEqual(sideChatCitation);
    const layout = useChatPaneStore.getState().layout!;
    const parentPane = findPaneByTarget(layout, threadTarget(parentThreadId))!;
    expect(layout.focusedPaneId).toBe(parentPane.id);
    expect(findPaneByTarget(layout, threadTarget(sideChatCitation.threadId))?.parent).toEqual(
      parentPane.target,
    );
  });

  it("shows the quote on the side chat's own route without room beside its parent", async () => {
    resetPanes();
    const router = createCitationRouter("/environment-one/thread-parent");
    await router.navigate(
      assistantCitationNavigation(sideChatCitation, sideChatParentId(sideChatShell)),
    );
    const activation = router.state.location.state.assistantCitationActivation;
    await revealAtRoute(router, sideChatCitation.threadId, { width: 600, height: 900 });

    expect(router.state.location.pathname).toBe("/environment-one/side-chat-one");
    expect(assistantCitationFromLocation(router.state.location.href)).toEqual(sideChatCitation);
    expect(router.state.location.state.assistantCitationActivation).toBe(activation);
  });

  it("keeps quotes from forks on their own thread", () => {
    const forkShell = { lineage: { ...sideChatShell.lineage, sideChat: false } };

    expect(
      assistantCitationNavigation(sideChatCitation, sideChatParentId(forkShell)).params.threadId,
    ).toBe(sideChatCitation.threadId);
  });
});

const parentThreadId = ThreadId.make("thread-parent");
const sideChatCitation = { ...citation, threadId: ThreadId.make("side-chat-one") };
const sideChatShell = {
  lineage: {
    parentThreadId,
    relationshipToParent: "fork" as const,
    rootThreadId: parentThreadId,
    sideChat: true,
  },
};

function threadTarget(threadId: ThreadId) {
  return { kind: "server" as const, threadRef: scopeThreadRef(citation.environmentId, threadId) };
}

function resetPanes() {
  useChatPaneStore.setState({
    layout: null,
    closed: [],
    parkedSideChats: [],
    openToSide: null,
    historyMode: "replace",
  });
}

/** What the routed pane's ChatView does once the side chat shell is known. */
function revealAtRoute(
  router: ReturnType<typeof createCitationRouter>,
  sideChatThreadId = sideChatCitation.threadId,
  workspace: PaneLayoutSize = { width: 1600, height: 900 },
) {
  const { pathname, state } = router.state.location;
  const routeThreadRef = scopeThreadRef(
    citation.environmentId,
    ThreadId.make(pathname.split("/").at(-1) ?? ""),
  );
  useChatPaneStore
    .getState()
    .reconcileRoute({ kind: "server", threadRef: routeThreadRef }, workspace);
  return revealSideChatCitation(
    router,
    routeThreadRef,
    sideChatThreadId,
    parentThreadId,
    state.assistantCitationActivation ?? state.__TSR_key ?? "",
    workspace,
  );
}
