import "~/index.css";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { FleetError, FleetId, type FleetInvitationPreview } from "@supaterm/contracts/fleet";
import type { AtomCommandResult } from "@supaterm/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { JoinFleetDialog } from "./JoinFleetDialog";

const preview: FleetInvitationPreview = {
  fleetId: FleetId.make("f".repeat(43)),
  kind: "computer",
  environmentId: EnvironmentId.make("studio"),
  label: "Studio",
  computers: ["Studio", "Linux box"],
};

function Owner(props: Pick<Parameters<typeof JoinFleetDialog>[0], "previewInvitation" | "join">) {
  const [open, setOpen] = useState(true);
  return <JoinFleetDialog computer="Laptop" open={open} onOpenChange={setOpen} {...props} />;
}

it("joins only after naming the computers that get full access, and says why it could not", async () => {
  const previewInvitation = vi.fn(async () => AsyncResult.success(preview));
  const join = vi.fn<(invitation: string) => Promise<AtomCommandResult<unknown, unknown>>>();
  join.mockResolvedValueOnce(
    AsyncResult.failure(
      Cause.fail(new FleetError({ reason: "unreachable", message: "Studio is asleep." })),
    ),
  );
  join.mockResolvedValueOnce(AsyncResult.success(null));
  await using _screen = await render(<Owner previewInvitation={previewInvitation} join={join} />);
  const dialog = page.getByRole("dialog");

  await userEvent.type(
    page.getByLabelText("Invitation link or four words"),
    " violin garden tiger lamp {Enter}",
  );
  await expect.element(dialog.getByText("Join 2 computers?")).toBeVisible();
  await expect.element(dialog.getByText(/full access to each other/)).toBeVisible();
  await expect.element(dialog.getByRole("listitem").nth(1)).toHaveTextContent("Linux box");
  expect(previewInvitation).toHaveBeenCalledExactlyOnceWith("violin garden tiger lamp");
  expect(join).not.toHaveBeenCalled();

  await userEvent.click(dialog.getByRole("button", { name: "Join fleet" }));
  await expect.element(dialog.getByRole("alert")).toHaveTextContent("Studio is asleep.");
  await userEvent.click(dialog.getByRole("button", { name: "Join fleet" }));
  await expect.element(dialog).not.toBeInTheDocument();
  expect(join.mock.calls).toEqual([["violin garden tiger lamp"], ["violin garden tiger lamp"]]);
});
