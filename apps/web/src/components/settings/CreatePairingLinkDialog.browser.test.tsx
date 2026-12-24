import { AuthStandardClientScopes } from "@supaterm/contracts/auth";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { authEnvironment } from "~/state/auth";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({ createPairingCredential: vi.fn(), revokePairingLink: vi.fn() }));

vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: unknown) =>
    command === authEnvironment.revokePairingLink
      ? state.revokePairingLink
      : state.createPairingCredential) as never,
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
