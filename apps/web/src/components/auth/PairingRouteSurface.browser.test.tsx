import * as AsyncResult from "effect/reactivity/AsyncResult";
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

const OVERSIZED_LABEL = "x".repeat(2400);

function setup(request: HostedPairingRequest) {
  state.request = request;
  state.connect.mockReset();
  state.connect.mockResolvedValue(AsyncResult.success({ environmentId: "backend" }));
}

it.each([
  { link: "a link", request: PAIRING_REQUEST, showsQrCode: true },
  {
    link: "a link too long for a QR code",
    request: {
      ...PAIRING_REQUEST,
      label: OVERSIZED_LABEL,
      pairingUrl: `https://app.example.com/pair?host=backend.example.com&label=${OVERSIZED_LABEL}#token=one-time`,
    },
    showsQrCode: false,
  },
])(
  "sends $link's pairing token only after the user confirms the backend",
  async ({ request, showsQrCode }) => {
    setup(request);
    await using screen = await render(<HostedPairingRouteSurface />);

    await expect.element(screen.getByText("https://backend.example.com")).toBeVisible();
    expect(screen.container.querySelector('svg[aria-label="Pairing link QR code"]') !== null).toBe(
      showsQrCode,
    );
    expect(state.connect).not.toHaveBeenCalled();

    await screen.getByRole("button", { name: "Add backend" }).click();
    await vi.waitFor(() =>
      expect(state.connect).toHaveBeenCalledExactlyOnceWith({ pairingUrl: request.pairingUrl }),
    );
  },
);
