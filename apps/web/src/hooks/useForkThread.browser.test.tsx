import { EnvironmentId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { useEffect } from "react";
import { act, render as renderUi, type Screen } from "../../test/render";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  connected: true,
  permitted: true,
  fork: vi.fn(async (_input: unknown) => ({ _tag: "Success" })),
  ready: vi.fn(async (_ref: unknown) => true),
  navigate: vi.fn(async (_input: unknown) => undefined),
}));

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: (() => state.navigate) as never,
}));
vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({
    connection: { phase: state.connected ? "connected" : "disconnected" },
  })) as never,
}));
vi.mock(import("../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => state.permitted,
}));
vi.mock(import("../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.fork) as never,
}));
vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  waitForThreadShell: state.ready as never,
}));

import { useForkThread } from "./useForkThread";

const thread = {
  environmentId: EnvironmentId.make("ssh-environment"),
  id: ThreadId.make("current-fork"),
  title: "A conversation",
};
const source = { sourceThreadId: ThreadId.make("inherited-source"), runId: RunId.make("run") };
const sourcePath = `/${thread.environmentId}/${thread.id}`;
const otherPath = `/${thread.environmentId}/other`;
let screen: Screen;
let action: ReturnType<typeof useForkThread>;

function Probe({ disabled }: { disabled: boolean }) {
  const result = useForkThread(thread, disabled);
  useEffect(() => {
    action = result;
  });
  return null;
}

async function render(disabled = false) {
  await screen.rerender(<Probe disabled={disabled} />);
}

async function setupTest() {
  await using resources = new AsyncDisposableStack();

  state.connected = true;
  state.permitted = true;
  state.fork.mockClear();
  state.ready.mockReset().mockResolvedValue(true);
  state.navigate.mockClear();

  screen = resources.use(await renderUi(null, { router: sourcePath }));

  return resources.move();
}

it("forks inherited history in the viewed environment and waits before navigation", async () => {
  await using _test = await setupTest();
  await render();
  let resolveReady: (value: boolean) => void = () => undefined;
  const ready = new Promise<boolean>((resolve) => {
    resolveReady = resolve;
  });
  state.ready.mockReturnValueOnce(ready);
  await act(async () => {
    const pending = action.onForkFromRun(source);
    await action.onForkFromRun(source);
    expect(state.fork).toHaveBeenCalledTimes(1);
    expect(state.fork).toHaveBeenCalledWith({
      environmentId: thread.environmentId,
      input: { ...source, targetThreadId: expect.any(String), title: "A conversation fork" },
    });
    expect(state.navigate).not.toHaveBeenCalled();
    resolveReady(true);
    await pending;
  });
  const [{ input }] = state.fork.mock.calls[0] as [{ input: { targetThreadId: string } }];
  expect(state.navigate).toHaveBeenCalledWith({
    to: "/$environmentId/$threadId",
    params: { environmentId: thread.environmentId, threadId: input.targetThreadId },
    replace: false,
  });
  expect(action.disabled).toBe(false);
});

it("does not submit when rewinding, disconnected, or without permission", async () => {
  await using _test = await setupTest();
  for (const [disabled, connected, permitted] of [
    [true, true, true],
    [false, false, true],
    [false, true, false],
  ] as const) {
    state.connected = connected;
    state.permitted = permitted;
    await render(disabled);
    expect(action.disabled).toBe(true);
    await act(() => action.onForkFromRun(source));
  }
  expect(state.fork).not.toHaveBeenCalled();
});

it("reports a missing thread shell and lets the user retry after failure", async () => {
  await using _test = await setupTest();
  await render();
  state.ready.mockResolvedValueOnce(false);
  await act(async () => {
    await expect(action.onForkFromRun(source)).rejects.toThrow("The fork was created");
  });
  expect(state.navigate).not.toHaveBeenCalled();
  expect(action.disabled).toBe(false);
  await act(() => action.onForkFromRun(source));
  expect(state.fork).toHaveBeenCalledTimes(2);
  expect(state.navigate).toHaveBeenCalledTimes(1);
});

it.each([
  ["while a response fork syncs", false],
  ["before a response fork starts", true],
])("stays in the chat the user starts opening %s", async (_, openFirst) => {
  await using _test = await setupTest();
  await render();
  const router = screen.router!;
  const otherLoaded = Promise.withResolvers<void>();
  const shellReady = Promise.withResolvers<boolean>();
  router.routeTree.update({
    beforeLoad: ({ location }: { location: { pathname: string } }) =>
      location.pathname === otherPath ? otherLoaded.promise : undefined,
  });
  state.ready.mockReturnValueOnce(shellReady.promise);
  const open = () => void router.navigate({ to: otherPath });
  if (openFirst) open();
  const pending = action.onForkFromRun(source);
  await vi.waitFor(() => expect(state.ready).toHaveBeenCalled());
  if (!openFirst) open();

  await act(async () => {
    shellReady.resolve(true);
    await pending;
  });
  await act(() => otherLoaded.resolve());

  expect(state.navigate).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(router.state.resolvedLocation?.pathname).toBe(otherPath));
});
