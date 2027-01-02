import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { SideThreadOpenTarget } from "@supaterm/contracts/settings";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { page } from "vite-plus/test/browser";
import { DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import { createContext, use } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../test/render";
import { __setClientSettingsForTests } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { Route as LinkedRoute } from "../routes/_chat.linked.$viaEnvironmentId.$linkedEnvironmentId.$linkedThreadId";
import { useChatPaneStore } from "../chatPanes/store";
import { makeThreadFixture } from "../test-fixtures";
import { useThreadHandoffBannerItem } from "./chat/ThreadHandoffBanner";
import { ChatPaneWorkspace } from "./chatPanes/ChatPaneWorkspace";
import "~/index.css";

const source = makeThreadFixture();
const departure = {
  state: "departed" as const,
  handoffId: "move",
  threadId: ThreadId.make("moved"),
  label: "Laptop",
};
const SourceShell = createContext(source);
const connect = vi.hoisted(() => vi.fn());

vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useQuietThreadShell: (ref) => {
    const thread = use(SourceShell);
    return ref?.environmentId === thread.environmentId && ref.threadId === thread.id
      ? thread
      : null;
  },
}));
vi.mock("./ChatView", () => ({ default: () => <SourceChat /> }));
vi.mock(import("../state/linkedThreadView"), () => ({
  useLinkedThreadView: () => ({ view: null, syncing: false, error: null, retry: () => {} }),
  useConnectLinkedEnvironment: () => ({
    state: { phase: "idle" },
    connect,
    addWithCode: () => {},
  }),
  linkedThreadItemSource: () => ({
    detail: () => {
      throw new Error("Unexpected timeline item read");
    },
  }),
}));
vi.mock("./chat/ReadOnlyThreadTimeline", () => ({ ReadOnlyThreadTimeline: () => null }));

function SourceChat() {
  const item = useThreadHandoffBannerItem(use(SourceShell));
  return <>{item?.actions}</>;
}

function RoutedWorkspace() {
  const target = useThreadRouteTarget();
  return target && <ChatPaneWorkspace target={target} />;
}

function setup(placement: SideThreadOpenTarget) {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sideThreadOpenTarget: placement });
  connect.mockReset();
  useChatPaneStore.setState({ layout: null, closed: [], openToSide: null });
  const root = createRootRoute({ component: RoutedWorkspace });
  const direct = createRoute({
    getParentRoute: () => root,
    path: "$environmentId/$threadId",
    component: () => null,
  });
  const linked = createRoute({
    getParentRoute: () => root,
    path: "linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
    validateSearch: LinkedRoute.options.validateSearch,
    component: () => null,
  });
  return createRouter({
    routeTree: root.addChildren([direct, linked]),
    history: createMemoryHistory({ initialEntries: [`/${source.environmentId}/${source.id}`] }),
  });
}

it.for(["main", "panel"] as const)(
  "follows the moved thread in the selected %s placement",
  async (placement) => {
    const router = setup(placement);
    await router.load();
    await page.viewport(1600, 900);
    const workspace = (shell: typeof source) => (
      <SourceShell value={shell}>
        <div className="h-dvh">
          <RouterProvider router={router} />
        </div>
      </SourceShell>
    );
    // Both thread routes must reconcile their URL and search into the workspace.
    await using screen = await render(workspace(source), { router: false });
    await vi.waitFor(() => expect(useChatPaneStore.getState().layout?.cells).toHaveLength(1));
    const handoff = { ...departure, environmentId: EnvironmentId.make("laptop-" + placement) };
    const read = screen.getByRole("button", { name: "Connect to interact" });
    if (placement === "panel") {
      const panes = useChatPaneStore.getState();
      const sourcePane = panes.layout!.focusedPaneId;
      await act(() => {
        panes.split(
          sourcePane,
          "right",
          {
            kind: "linked",
            target: {
              viaEnvironmentId: source.environmentId,
              environmentId: handoff.environmentId,
              threadId: handoff.threadId,
            },
          },
          { width: 1600, height: 900 },
        );
      });
      await expect.element(read).toBeVisible();
      expect(connect).not.toHaveBeenCalled();
    }
    await screen.rerender(workspace({ ...source, handoff }));
    if (placement === "panel") {
      expect(connect).not.toHaveBeenCalled();
      await act(() => useChatPaneStore.getState().focusIndex(0));
    }
    const href = `/linked/environment-test/${handoff.environmentId}/moved?connect=true`;
    await vi.waitFor(() => expect(router.state.location.href).toBe(href));
    await expect.element(read).toBeVisible();
    await vi.waitFor(() => expect(connect).toHaveBeenCalledWith({ unasked: true }));
    if (placement === "main") {
      expect(useChatPaneStore.getState().layout?.cells).toHaveLength(1);
      return;
    }
    const panes = useChatPaneStore.getState();
    await act(() => {
      panes.close(panes.layout!.focusedPaneId);
    });
    await expect.element(read).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Open on Laptop" }).click();
    await expect.element(read).toBeVisible();
  },
);
