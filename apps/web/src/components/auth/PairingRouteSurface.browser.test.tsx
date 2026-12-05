import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import type { HostedPairingRequest } from "../../hostedPairing";

const PAIRING_REQUEST: HostedPairingRequest = {
  host: "backend.example.com",
  token: "one-time",
  label: "",
  pairingUrl: "https://app.example.com/pair?host=backend.example.com#token=one-time",
};

const state = vi.hoisted(() => ({
  connect: vi.fn(),
  request: null as HostedPairingRequest | null,
}));

vi.mock("../../connection/onboarding", () => ({ connectPairing: {} }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.connect }));
vi.mock("../../environments/primary", () => ({
  peekPairingTokenFromUrl: () => null,
  stripPairingTokenFromUrl: () => undefined,
  submitServerAuthCredential: () => Promise.resolve(),
}));
vi.mock("../../hostedPairing", () => ({ readHostedPairingRequest: () => state.request }));

import { HostedPairingRouteSurface } from "./PairingRouteSurface";

function setup(request = PAIRING_REQUEST) {
  state.request = request;
  state.connect.mockReset();
  state.connect.mockResolvedValue(AsyncResult.success(undefined));
}

it("sends a link's pairing token only after the user confirms the backend", async () => {
  setup();
  await using screen = await render(<HostedPairingRouteSurface />);

  await expect.element(screen.getByText("https://backend.example.com")).toBeVisible();
  expect(state.connect).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Add backend" }).click();
  await vi.waitFor(() =>
    expect(state.connect).toHaveBeenCalledExactlyOnceWith({
      pairingUrl: "https://app.example.com/pair?host=backend.example.com#token=one-time",
    }),
  );
});

it("still offers to add the backend when the link is too long for a QR code", async () => {
  const label = "x".repeat(2400);
  setup({
    ...PAIRING_REQUEST,
    label,
    pairingUrl: `https://app.example.com/pair?host=backend.example.com&label=${label}#token=one-time`,
  });
  await using screen = await render(<HostedPairingRouteSurface />);

  await expect.element(screen.getByRole("button", { name: "Add backend" })).toBeVisible();
});
