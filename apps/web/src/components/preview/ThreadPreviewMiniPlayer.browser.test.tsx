import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { DeviceServiceState } from "@supaterm/contracts/device";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import {
  type PreviewMiniPlayerSource,
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
} from "../../previewMiniPlayerStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { deviceEnvironment } from "../../state/device";
import { ChatCanvas } from "../chat/ChatCanvas";
import { createChatCanvasStore } from "../chat/canvasStore";
import { applyDeviceSnapshot, resetDeviceSessionBaselinesForTests } from "./agentOpenedPreviews";
import { ThreadPreviewMiniPlayer } from "./ThreadPreviewMiniPlayer";
import { useThreadPreviewCanvasSource } from "./threadPreviewMiniPlayerState";

vi.mock(import("../device/DeviceStreamView"), () => ({
  DeviceStreamView: (({ viewId }: { viewId: string }) => (
    <div data-testid="stream" data-view-id={viewId} />
  )) as never,
}));

const threadRef = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-1"));
const defaultThreadRef = threadRef;
const phone: PreviewMiniPlayerSource = {
  kind: "device",
  hostId: "local",
  deviceId: "phone",
  platform: "ios",
  name: "Phone",
};

function Harness({ threadRef = defaultThreadRef }: { readonly threadRef?: ScopedThreadRef }) {
  const [store] = useState(createChatCanvasStore);
  const miniPlayer = usePreviewMiniPlayerStore((state) =>
    selectThreadPreviewMiniPlayer(state.byThreadKey, threadRef),
  );
  const preview = useThreadPreviewCanvasSource(threadRef, miniPlayer);
  return (
    <ChatCanvas
      store={store}
      rightPanelOpen={false}
      threadRef={threadRef}
      preview={preview}
      composerOverlayElement={null}
    >
      {miniPlayer ? (
        <ThreadPreviewMiniPlayer threadRef={threadRef} miniPlayer={miniPlayer} />
      ) : null}
    </ChatCanvas>
  );
}

it("keeps a floating device closed when the agent opens that device again", async () => {
  using _state = vi
    .spyOn(deviceEnvironment, "state")
    .mockReturnValue(Atom.make<AsyncResult.AsyncResult<DeviceServiceState>>(AsyncResult.initial()));
  using _stores = {
    [Symbol.dispose]: () => {
      usePreviewMiniPlayerStore.getState().removeThread(threadRef);
      useRightPanelStore.getState().removeThread(threadRef);
      resetDeviceSessionBaselinesForTests();
    },
  };
  resetDeviceSessionBaselinesForTests();
  usePreviewMiniPlayerStore.getState().open(threadRef, phone);
  const container = document.createElement("div");
  container.style.cssText = "display:flex;position:fixed;inset:0;width:1200px;height:800px";
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <Harness />
    </RegistryContext.Provider>,
    { container },
  );
  const floating = () =>
    selectThreadPreviewMiniPlayer(usePreviewMiniPlayerStore.getState().byThreadKey, threadRef);

  await act(() =>
    screen.container
      .querySelector<HTMLElement>('button[aria-label="Close floating preview"]')!
      .click(),
  );
  expect(floating()).toBeNull();

  const snapshot = (openedAt: string | null) =>
    ({
      hosts: [],
      hostStatus: "ready",
      hostStatuses: {},
      devices: [
        {
          hostId: phone.hostId,
          id: phone.deviceId,
          platform: phone.platform,
          name: phone.name,
          version: "18",
          booted: true,
          physical: false,
        },
      ],
      sessions:
        openedAt === null
          ? []
          : [
              {
                threadId: threadRef.threadId,
                hostId: phone.hostId,
                deviceId: phone.deviceId,
                platform: phone.platform,
                openedAt,
              },
            ],
      onboardingCompleted: true,
      agentAccessEnabled: true,
      hubBasePath: "/api/device-hub",
      revision: 0,
    }) as unknown as DeviceServiceState;
  const floatingTarget = { sheetLayout: false, openTarget: "floating" } as const;
  applyDeviceSnapshot(threadRef.environmentId, snapshot(null), floatingTarget);
  applyDeviceSnapshot(
    threadRef.environmentId,
    snapshot("2026-01-01T00:05:00.000Z"),
    floatingTarget,
  );
  expect(floating()).toBeNull();
});
