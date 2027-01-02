import "~/index.css";
import { AuthStandardClientScopes } from "@supaterm/contracts/auth";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { authEnvironment } from "~/state/auth";
import { fleetEnvironment } from "~/state/fleet";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  createPairingCredential: vi.fn(),
  revokePairingLink: vi.fn(),
  inviteToFleet: vi.fn(),
  fleetId: null as string | null,
}));

vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: unknown) =>
    command === authEnvironment.revokePairingLink
      ? state.revokePairingLink
      : command === fleetEnvironment.invite
        ? state.inviteToFleet
        : state.createPairingCredential) as never,
}));
vi.mock(import("~/state/fleet"), async (original) => ({
  ...(await original()),
  useInvitingFleet: (() => ({ fleetId: state.fleetId, pending: false })) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
}));

import { CreatePairingLinkDialog } from "./CreatePairingLinkDialog";

it("creates an invitation on Enter and revokes it if the dialog unmounts before it arrives", async () => {
  const pending = Promise.withResolvers<unknown>();
  state.createPairingCredential.mockReset().mockReturnValue(pending.promise);
  state.revokePairingLink.mockReset().mockResolvedValue({ _tag: "Success" });
  const onCreated = vi.fn();
  await using screen = await render(
    <CreatePairingLinkDialog
      environmentId={EnvironmentId.make("local")}
      triggerRef={createRef()}
      mode="direct"
      delegatableScopes={[...AuthStandardClientScopes]}
      onCreated={onCreated}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Pair a device" }));
  await userEvent.type(page.getByPlaceholder("e.g. Living room iPad"), "iPad{Enter}");

  await vi.waitFor(() => expect(state.createPairingCredential).toHaveBeenCalledOnce());
  expect(state.createPairingCredential).toHaveBeenCalledWith(
    expect.objectContaining({ input: expect.objectContaining({ label: "iPad" }) }),
  );

  await screen.unmount();
  pending.resolve({ _tag: "Success", value: { id: "late" } });
  await vi.waitFor(() =>
    expect(state.revokePairingLink).toHaveBeenCalledWith({
      environmentId: "local",
      input: { id: "late" },
    }),
  );
  expect(onCreated).not.toHaveBeenCalled();
});

it("pairs with the whole fleet unless the access or the computer is narrowed", async () => {
  const expiresAt = DateTime.makeUnsafe("2030-01-01T00:00:00Z");
  const fleetId = "f".repeat(43);
  state.fleetId = fleetId;
  state.createPairingCredential
    .mockReset()
    .mockResolvedValue({ _tag: "Success", value: { id: "one", credential: "ONE", expiresAt } });
  state.inviteToFleet.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { id: "all", credential: "ALL", expiresAt, kind: "app", fleetId },
  });
  const onCreated = vi.fn();
  await using screen = await render(
    <CreatePairingLinkDialog
      environmentId={EnvironmentId.make("local")}
      triggerRef={createRef()}
      mode="direct"
      delegatableScopes={[...AuthStandardClientScopes]}
      onCreated={onCreated}
    />,
  );
  const create = async (...choices: ReadonlyArray<RegExp>) => {
    await userEvent.click(screen.getByRole("button", { name: "Pair a device" }));
    for (const choice of choices) await userEvent.click(page.getByRole("radio", { name: choice }));
    await userEvent.click(page.getByRole("button", { name: "Create invitation" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  };

  await create();
  expect(state.inviteToFleet).toHaveBeenCalledExactlyOnceWith({
    environmentId: "local",
    input: { kind: "app", words: false },
  });
  expect(onCreated).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: "all", fleet: { kind: "app", fleetId } }),
  );

  await create(/^Read only/);
  await create(/^Only/);
  expect(state.inviteToFleet).toHaveBeenCalledOnce();
  expect(state.createPairingCredential).toHaveBeenCalledTimes(2);
  expect(onCreated.mock.lastCall![0]).not.toHaveProperty("fleet");
});
