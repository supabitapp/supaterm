import "~/index.css";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { PairingOutcome } from "@supaterm/client-runtime/connection";
import type { AtomCommandResult } from "@supaterm/client-runtime/state/runtime";
import { useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { render, stubGlobal } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";

const mocks = vi.hoisted(() => ({
  connectSshEnvironment: vi.fn<(input: unknown) => Promise<AtomCommandResult<void, Error>>>(
    async () => AsyncResult.success(undefined),
  ),
  connectPairing: vi.fn<(input: unknown) => Promise<AtomCommandResult<PairingOutcome, Error>>>(
    async () => AsyncResult.success({ environmentId: "paired" as EnvironmentId }),
  ),
  refresh: () => {},
}));

vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: unknown) => command) as never,
}));
vi.mock(import("~/connection/onboarding"), async (original) => ({
  ...(await original()),
  connectSshEnvironment: mocks.connectSshEnvironment as never,
  connectPairing: mocks.connectPairing as never,
}));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: [],
    isPending: false,
    error: null,
    refresh: mocks.refresh,
  })) as never,
}));
vi.mock(import("~/state/server"), async (original) => ({
  ...(await original()),
  primaryServerKeybindingsAtom: Atom.make([]) as never,
}));

import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { DesktopBridge, DesktopPairingWordsResult } from "@supaterm/contracts/ipc";
import { buildPairingAppLink } from "@supaterm/shared/remote";
import type { AddEnvironmentPrefill } from "~/state/linkedThreadView";
import { AddEnvironmentDialog } from "./AddEnvironmentDialog";

function Owner({
  prefill = null,
  routeTarget = null,
}: {
  readonly prefill?: AddEnvironmentPrefill | null;
  readonly routeTarget?: Pick<AddEnvironmentPrefill, "environmentId" | "label"> | null;
}) {
  const [open, setOpen] = useState(prefill !== null || routeTarget !== null);
  const [error, setError] = useState<string | null>(null);
  return (
    <AppAtomRegistryProvider>
      <AddEnvironmentDialog
        open={open}
        prefill={prefill}
        routeTarget={routeTarget}
        error={error}
        savedEnvironments={[]}
        onOpenChange={setOpen}
        onErrorChange={setError}
      />
    </AppAtomRegistryProvider>
  );
}

function setup(bridge: Partial<DesktopBridge> = {}) {
  mocks.connectSshEnvironment.mockClear();
  mocks.connectPairing.mockClear();
  return stubGlobal("desktopBridge", bridge);
}

const manualOrSsh = () => page.getByRole("button", { name: "Address or SSH" });
const sshCard = () => page.getByRole("button", { name: /^SSH/ });

async function openDialogOnSsh() {
  await userEvent.click(page.getByRole("button", { name: "Connect an environment" }));
  await userEvent.click(manualOrSsh());
  await userEvent.click(sshCard());
  await expect.element(sshCard()).toHaveAttribute("aria-pressed", "true");
}

async function expectDefaultModeAfterReopen() {
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Connect an environment" }));
  await expect.element(page.getByRole("textbox", { name: "Pairing words" })).toBeInTheDocument();
  await expect.element(sshCard()).not.toBeInTheDocument();
  await expect.element(page.getByPlaceholder("PAIRCODE")).not.toBeInTheDocument();
}

describe("AddEnvironmentDialog", () => {
  it("pairs with a machine chosen elsewhere only if it answers as that machine", async () => {
    using _bridge = setup();
    const vm = EnvironmentId.make("vm");
    await using _screen = await render(
      <Owner prefill={{ environmentId: vm, label: "vm", host: "vm.example.ts.net" }} />,
    );

    await userEvent.fill(page.getByPlaceholder("PAIRCODE"), "PAIRCODE");
    await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Connect" }));

    await vi.waitFor(() => expect(mocks.connectPairing).toHaveBeenCalledOnce());
    expect(mocks.connectPairing.mock.calls[0]![0]).toMatchObject({ expectedEnvironmentId: vm });
  });

  it("connects over SSH to a machine chosen elsewhere only if it answers as that machine", async () => {
    using _bridge = setup();
    const vm = EnvironmentId.make("vm");
    await using _screen = await render(
      <Owner prefill={{ environmentId: vm, label: "vm", host: "vm.example.ts.net" }} />,
    );

    await userEvent.click(sshCard());
    await userEvent.fill(page.getByPlaceholder("Search hosts or type devbox"), "devbox");
    await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Connect" }));

    await vi.waitFor(() => expect(mocks.connectSshEnvironment).toHaveBeenCalledOnce());
    expect(mocks.connectSshEnvironment.mock.calls[0]![0]).toMatchObject({
      expectedEnvironmentId: vm,
    });
  });

  it("pairs through the link its pairing words unlock, and says why words failed", async () => {
    const joinPairingWords = vi
      .fn<(words: string) => Promise<DesktopPairingWordsResult>>()
      .mockResolvedValueOnce({ _tag: "Failed", reason: "used" })
      .mockResolvedValueOnce({ _tag: "Joined", pairingUrl: "https://vm.example/pair#token=one" });
    using _bridge = setup({ joinPairingWords });
    const vm = EnvironmentId.make("vm");
    await using _screen = await render(
      <Owner prefill={{ environmentId: vm, label: "vm", host: "vm.example.ts.net" }} />,
    );
    const add = page.getByRole("dialog").getByRole("button", { name: "Connect" });

    await userEvent.click(page.getByRole("button", { name: "Back to pairing" }));
    await userEvent.fill(
      page.getByRole("textbox", { name: "Pairing words" }),
      "Amber lake fern moss",
    );
    await userEvent.click(add);
    await expect
      .element(page.getByRole("dialog").getByText(/These words were already used/))
      .toBeInTheDocument();
    expect(mocks.connectPairing).not.toHaveBeenCalled();

    await userEvent.click(add);
    await vi.waitFor(() => expect(mocks.connectPairing).toHaveBeenCalledOnce());
    expect(joinPairingWords.mock.calls).toEqual([
      ["amber-lake-fern-moss"],
      ["amber-lake-fern-moss"],
    ]);
    expect(mocks.connectPairing.mock.calls[0]![0]).toEqual({
      pairingUrl: "https://vm.example/pair#token=one",
      expectedEnvironmentId: vm,
    });
  });

  it.each(["new", "linked", "route"])(
    "replaces a pasted invitation and submits it intact for a %s machine",
    async (target) => {
      using _bridge = setup();
      const vm = { environmentId: EnvironmentId.make("vm"), label: "VM", host: "https://vm.test" };
      await using _screen = await render(
        <Owner
          prefill={target === "linked" ? vm : null}
          routeTarget={target === "route" ? vm : null}
        />,
      );
      if (target === "new") {
        await userEvent.click(page.getByRole("button", { name: "Connect an environment" }));
      } else {
        await expect.element(page.getByPlaceholder("PAIRCODE")).toBeInTheDocument();
        await userEvent.click(page.getByRole("button", { name: "Back to pairing" }));
      }
      const value = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/pair#token=PAIRCODE&env=vm&iroh=`;
      const input = page.getByRole("dialog").getByRole("textbox");
      const paste = (text: string) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", text);
        input
          .element()
          .dispatchEvent(
            new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
          );
      };
      paste("https://old.test/pair#token=old");
      await expect.element(input).toHaveValue("https://old.test");
      paste(buildPairingAppLink(value));
      await expect
        .element(page.getByRole("textbox", { name: "Invitation" }))
        .toHaveValue("Encrypted Relay");
      if (target === "new") {
        await userEvent.click(page.getByRole("button", { name: "Clear invitation" }));
        await expect.element(input).toHaveValue("");
        await userEvent.click(manualOrSsh());
        await userEvent.fill(page.getByPlaceholder("PAIRCODE"), "OLD");
        await userEvent.fill(page.getByPlaceholder("http://192.168.1.100:7007"), value);
        await expect.element(input).toHaveValue("Encrypted Relay");
        await expect.element(manualOrSsh()).not.toBeInTheDocument();
      } else {
        await userEvent.type(input, "x");
        await expect.element(input).toHaveValue("Encrypted Relay");
      }
      await userEvent.click(
        page.getByRole("dialog").getByRole("button", {
          name: target === "route" ? "Add route" : "Connect",
        }),
      );
      await vi.waitFor(() =>
        expect(mocks.connectPairing).toHaveBeenCalledExactlyOnceWith({
          pairingUrl: value,
          ...(target === "new" ? {} : { expectedEnvironmentId: vm.environmentId }),
        }),
      );
    },
  );

  it("reopens on pairing words after adding an SSH environment", async () => {
    using _bridge = setup();
    await using _screen = await render(<Owner />);

    await openDialogOnSsh();
    await userEvent.fill(page.getByPlaceholder("Search hosts or type devbox"), "devbox");
    await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Connect" }));
    expect(mocks.connectSshEnvironment).toHaveBeenCalledOnce();

    await expectDefaultModeAfterReopen();
  });
});
