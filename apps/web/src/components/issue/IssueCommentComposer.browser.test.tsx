import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { IssueTrackerKind } from "@supaterm/contracts/issue";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { IssueCommentComposer } from "./IssueCommentComposer";

const { comment } = vi.hoisted(() => ({ comment: vi.fn() }));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => comment }));

it("keeps a reply on a failed post and starts the next comment as an internal note", async () => {
  comment
    .mockReset()
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail("Try again")))
    .mockResolvedValue(AsyncResult.success(undefined));
  const panel = (key: string) => (
    <IssueCommentComposer
      key={key}
      environmentId={EnvironmentId.make("draft-env")}
      reference={{
        projectId: ProjectId.make("support"),
        tracker: IssueTrackerKind.make("jira"),
        scope: "SUP",
        key,
      }}
      issueUrl={`https://example.atlassian.net/browse/${key}`}
      blocked={null}
      audiences
    />
  );
  await using screen = await render(panel("SUP-12"));
  const field = screen.getByRole("textbox", { name: "Add a comment" });
  const send = screen.getByRole("button", { name: "Comment", exact: true });
  const internal = screen.getByRole("button", { name: "Internal note" });
  const reply = screen.getByRole("button", { name: "Reply to customer" });

  await userEvent.fill(field, "The billing portal is available again.");
  await internal.click();
  await page.getByRole("menuitemradio", { name: "Reply to customer" }).click();
  await screen.rerender(panel("SUP-13"));
  await expect.element(field).toHaveValue("");
  await expect.element(internal).toBeInTheDocument();

  await screen.rerender(panel("SUP-12"));
  await expect.element(reply).toBeInTheDocument();
  await send.click();
  await expect.element(send).toBeEnabled();
  await expect.element(field).toHaveValue("The billing portal is available again.");
  await send.click();
  await expect.element(internal).toBeInTheDocument();
  await expect.element(field).toHaveValue("");

  await userEvent.fill(field, "Customer confirmed on a call.");
  await send.click();
  expect(comment.mock.calls.map(([{ input }]) => input.audience)).toEqual([
    "public",
    "public",
    "internal",
  ]);
});
