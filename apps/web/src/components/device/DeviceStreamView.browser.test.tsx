import { RegistryContext } from "@effect/atom-react";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import "~/index.css";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render, stubGlobal } from "../../../test/render";

vi.mock(import("~/state/device"), async (original) => ({
  ...(await original()),
  useDeviceHubAccess: () => access,
}));
vi.mock(import("./DevicePhoneViewport"), () => ({
  DevicePhoneViewport: () => <></>,
}));
import { OwnerWindowContext } from "~/lib/ownerWindow";
import { deviceStreamScreenAtom } from "./deviceStreamScreen";
import { DeviceStreamView } from "./DeviceStreamView";

const access = { httpBase: "http://test", wsBase: "ws://test", query: {}, credentials: true };
function setup() {
  const registry = AtomRegistry.make();
  const size = deviceStreamScreenAtom("test-view");
  const unmount = registry.mount(size);
  const touches: unknown[] = [];
  const keys: unknown[] = [];
  const closed = vi.fn();
  const connected = vi.fn();
  const image = vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(() => {});
  // Select MJPEG without starting a WebCodecs decoder. Input uses the real stream client.
  const decoder = stubGlobal("VideoDecoder", undefined);
  Reflect.deleteProperty(globalThis, "VideoDecoder");
  const fetch = stubGlobal("fetch", () => Promise.resolve(new Response("prime")));
  // The client opens its input socket only after the MJPEG prime resolves.
  type InputSocket = {
    onmessage?: (event: { data: ArrayBuffer }) => void;
  };
  let open!: (socket: InputSocket) => void;
  const opened = new Promise<InputSocket>((resolve) => {
    open = resolve;
  });
  const socket = stubGlobal(
    "WebSocket",
    class {
      static OPEN = 1;
      readyState = 1;
      constructor() {
        connected();
        open(this);
      }
      onmessage?: (event: { data: ArrayBuffer }) => void;
      send(message: string | Uint8Array) {
        if (typeof message !== "string" && message[0] === 0x06) {
          keys.push(JSON.parse(new TextDecoder().decode(message.subarray(1))).type);
        }
        if (typeof message !== "string" && message[0] === 0x03) {
          touches.push(JSON.parse(new TextDecoder().decode(message.subarray(1))));
        }
      }
      close = closed;
    },
  );
  return {
    view: () => (
      <RegistryContext.Provider value={registry}>
        <div style={{ width: 400, height: 800 }}>{view()}</div>
      </RegistryContext.Provider>
    ),
    [Symbol.dispose]() {
      unmount();
      registry.dispose();
      image.mockRestore();
      socket[Symbol.dispose]();
      fetch[Symbol.dispose]();
      decoder[Symbol.dispose]();
    },
    size: () => registry.get(size),
    touches,
    keys,
    connected,
    closed,
    async configure(inputUnavailable = false) {
      const json = new TextEncoder().encode(
        JSON.stringify({ width: 400, height: 800, orientation: "portrait", inputUnavailable }),
      );
      const packet = new Uint8Array(1 + json.length);
      packet[0] = 0x82;
      packet.set(json, 1);
      const input = await opened;
      input.onmessage?.({ data: Uint8Array.of(0x83).buffer });
      input.onmessage?.({ data: packet.buffer });
    },
  };
}

function view() {
  return (
    <DeviceStreamView
      viewId="test-view"
      hostId="local"
      environmentId={EnvironmentId.make("test")}
      deviceId="test"
      platform="ios"
      visible
      allowPhoneView={false}
      renderControls={(controls) => (
        <output>
          {controls.handle?.inputConnected ? "Input connected" : "Input disconnected"}
        </output>
      )}
    />
  );
}

// router: false because the device view renders no links and never navigates.
const options = { router: false } as const;

function flatPointer(container: HTMLElement) {
  const surface = container.querySelector<HTMLElement>('[role="application"] > div')!;
  // Synthetic IDs exercise concurrent touches independently of the browser's capture state.
  surface.setPointerCapture = () => {};
  const rect = new DOMRect(0, 0, 400, 800);
  surface.getBoundingClientRect = () => rect;
  return {
    send(type: string, pointerId: number, x = 0.25, y = 0.25) {
      surface.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId,
          pointerType: "touch",
          clientX: rect.left + rect.width * x,
          clientY: rect.top + rect.height * y,
        }),
      );
    },
  };
}

it("releases held input on hide and reconnects only after a sustained absence", async () => {
  using input = setup();
  const frame = document.createElement("iframe");
  document.body.append(frame);
  using _remove = { [Symbol.dispose]: () => frame.remove() };
  const owner = frame.contentWindow!;
  using visibility = vi.spyOn(owner.document, "visibilityState", "get").mockReturnValue("visible");
  await using screen = await render(
    <OwnerWindowContext value={owner}>{input.view()}</OwnerWindowContext>,
    options,
  );
  await act(() => input.configure());
  await expect.element(screen.getByText("Input connected", { exact: true })).toBeVisible();
  flatPointer(screen.container).send("pointerdown", 7);
  screen
    .getByRole("application")
    .element()
    .dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "a", code: "KeyA" }));
  const hide = async (value: boolean) => {
    visibility.mockReturnValue(value ? "hidden" : "visible");
    await act(() => {
      owner.document.dispatchEvent(new Event("visibilitychange"));
    });
  };
  {
    using _timers = fakeTimers();
    await hide(true);
    expect(input.keys).toEqual(["down", "up"]);
    expect(input.touches).toEqual([
      { type: "begin", x: 0.25, y: 0.25 },
      { type: "end", x: 0.25, y: 0.25 },
    ]);
    await act(() => vi.advanceTimersByTime(1_000));
    await hide(false);
    await act(() => vi.advanceTimersByTime(5_000));
    expect(input.closed).not.toHaveBeenCalled();
    await hide(true);
    await act(() => vi.advanceTimersByTime(5_000));
  }
  await vi.waitFor(() => expect(input.closed).toHaveBeenCalledOnce());
  expect(input.size()).toMatchObject({ width: 400, height: 800 });
  expect(input.connected).toHaveBeenCalledOnce();
  await hide(false);
  await vi.waitFor(() => expect(input.connected).toHaveBeenCalledTimes(2));
});

it("forwards key-up after the device accepts input again", async () => {
  using input = setup();
  await using screen = await render(input.view(), options);
  await act(() => input.configure());
  const device = screen.getByRole("application").element();
  const shift = { bubbles: true, key: "Shift", code: "ShiftLeft" };
  device.dispatchEvent(new KeyboardEvent("keydown", shift));
  await act(() => input.configure(true));
  await act(() => input.configure());
  device.dispatchEvent(new KeyboardEvent("keyup", shift));
  expect(input.keys).toEqual(["down", "up"]);
});

it.each(["pointerup"])(
  "ends the owned flat pointer exactly once on %s, then accepts a new pointer",
  async (ending) => {
    using input = setup();
    const { configure, touches } = input;
    await using screen = await render(input.view(), options);
    await act(async () => configure());
    await expect.element(screen.getByText("Input connected", { exact: true })).toBeVisible();
    const { send } = flatPointer(screen.container);
    send("pointerdown", 7);
    send("pointermove", 7, 0.5, 0.5);
    send("lostpointercapture", 8, 0, 0);
    // Capture loss reports its own point; the end must still use the last move.
    const at = ending === "lostpointercapture" ? 0 : 0.5;
    send(ending, 7, at, at);
    send("lostpointercapture", 7, 0, 0);
    send("pointerup", 7);
    send("pointermove", 7);
    send("pointerdown", 9);
    send("pointerup", 9);
    expect(touches).toEqual([
      { type: "begin", x: 0.25, y: 0.25 },
      { type: "move", x: 0.5, y: 0.5 },
      { type: "end", x: 0.5, y: 0.5 },
      { type: "begin", x: 0.25, y: 0.25 },
      { type: "end", x: 0.25, y: 0.25 },
    ]);
  },
);

it("lets Tab and Shift+Tab leave the screen while input is unavailable", async () => {
  using input = setup();
  await using screen = await render(
    <>
      <button type="button">Before</button>
      {input.view()}
      <button type="button">After</button>
    </>,
    options,
  );
  await act(() => input.configure(true));
  await expect.element(screen.getByText("Input disconnected", { exact: true })).toBeVisible();
  const deviceScreen = screen.getByRole("application");
  deviceScreen.element().focus();
  await userEvent.tab();
  await expect.element(screen.getByRole("button", { name: "After" })).toHaveFocus();
  deviceScreen.element().focus();
  await userEvent.tab({ shift: true });
  await expect.element(screen.getByRole("button", { name: "Before" })).toHaveFocus();
});
