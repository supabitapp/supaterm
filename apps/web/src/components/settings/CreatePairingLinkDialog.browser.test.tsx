import { AuthStandardClientScopes, EnvironmentId } from "@supaterm/contracts";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({ createPairingCredential: vi.fn() }));

vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.createPairingCredential) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
}));

import { CreatePairingLinkDialog } from "./CreatePairingLinkDialog";

it("creates the link when Enter is pressed in the device name field", async () => {
  state.createPairingCredential.mockReset().mockReturnValue(new Promise(() => {}));
  await using screen = await render(
    <CreatePairingLinkDialog
      environmentId={EnvironmentId.make("local")}
      triggerRef={createRef()}
      relayEnabled={false}
      pairingWordsAvailable={false}
      delegatableScopes={[...AuthStandardClientScopes]}
      onPairingLinkCreated={() => {}}
      onPairingWordsCreated={() => {}}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Add device" }));
  await userEvent.type(page.getByPlaceholder("e.g. Living room iPad"), "iPad{Enter}");

  await vi.waitFor(() => expect(state.createPairingCredential).toHaveBeenCalledOnce());
  expect(state.createPairingCredential).toHaveBeenCalledWith(
    expect.objectContaining({ input: expect.objectContaining({ label: "iPad" }) }),
  );
});
