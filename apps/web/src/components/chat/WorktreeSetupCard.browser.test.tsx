import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  pendingWorktreeSetupStage,
  type WorktreeSetupSnapshot,
  type WorktreeSetupStage,
} from "@supaterm/contracts/worktreeSetup";
import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { WorktreeSetupCard } from "./WorktreeSetupCard";

const startedAt = "2026-01-01T00:00:00.000Z";
const endedAt = "2026-01-01T00:00:12.000Z";

const step = (
  id: WorktreeSetupStage["id"],
  stage: Partial<WorktreeSetupStage>,
): WorktreeSetupStage => ({
  ...pendingWorktreeSetupStage(id),
  startedAt,
  endedAt: stage.status === "running" ? null : endedAt,
  ...stage,
});

function setupCard(
  snapshot: Pick<WorktreeSetupSnapshot, "phase" | "stages">,
  openRows = new Map<string, boolean>(),
) {
  return (
    <WorktreeSetupCard
      environmentId={EnvironmentId.make("local")}
      threadRef={null}
      projectRoot="/repo"
      openRows={openRows}
      onCancel={null}
      onSkipWorktree={null}
      onSkipScript={null}
      onOpenTerminal={null}
      embedded={snapshot.phase === "done"}
      snapshot={{
        threadId: ThreadId.make("setup"),
        sequence: 4,
        startedAt,
        endedAt: snapshot.phase === "running" ? null : endedAt,
        branch: "feature",
        baseRef: "main",
        worktreePath: "/repo/feature",
        error: null,
        setupScript: { name: "Install dependencies", command: "vp i", terminalId: "setup" },
        ...snapshot,
      }}
    />
  );
}

it.each(["done", "failed"] as const)(
  "reopens setup steps when the script is %s",
  async (status) => {
    const failure =
      "Could not start the setup command because the configured working directory no longer exists";
    await using screen = await render(
      setupCard({
        phase: "done",
        stages: [
          step("checkout", { status: "done" }),
          step("setup-script", {
            status,
            detail: status === "failed" ? failure : null,
            tail: status === "failed" ? [] : ["Installed 42 packages"],
          }),
        ],
      }),
    );
    const summary = screen.getByRole("button", { name: /Worktree ready/ });
    await expect.element(summary).toHaveAttribute("aria-expanded", "false");
    await summary.click();
    await expect.element(screen.getByText("Check out files")).toBeVisible();
    const output = screen.getByText(status === "failed" ? failure : "Installed 42 packages");
    const script = screen.getByRole("button", {
      name: status === "failed" ? "Install dependencies, failed, 12s" : "Install dependencies, 12s",
    });
    await expect.element(script).toHaveAttribute("aria-expanded", String(status === "failed"));
    if (status === "done") {
      await expect.element(output).not.toBeInTheDocument();
      await script.click();
    }
    await expect.element(output).toBeVisible();
    await script.click();
    await expect.element(script).toHaveAttribute("aria-expanded", "false");
    await expect.element(output).not.toBeInTheDocument();
    await summary.click();
    await expect.element(summary).toHaveAttribute("aria-expanded", "false");
  },
);

it("keeps a running step the way the reader left it after the card scrolls away", async () => {
  const openRows = new Map<string, boolean>();
  const card = () =>
    setupCard(
      {
        phase: "running",
        stages: [
          step("checkout", { status: "done" }),
          step("setup-script", { status: "running", tail: ["Resolving packages"] }),
        ],
      },
      openRows,
    );
  await using screen = await render(card());
  const script = screen.getByRole("button", { name: "Install dependencies, running" });
  const output = screen.getByText("Resolving packages");
  await expect.element(script).toHaveAttribute("aria-expanded", "true");
  await expect.element(output).toBeVisible();
  await script.click();
  await expect.element(output).not.toBeInTheDocument();
  const checkout = screen.getByRole("button", { name: "Check out files, 12s" });
  await checkout.click();
  await expect.element(screen.getByText("Path /repo/feature")).toBeVisible();

  await screen.rerender(<div />);
  await expect.element(checkout).not.toBeInTheDocument();
  await screen.rerender(card());
  await expect.element(script).toHaveAttribute("aria-expanded", "false");
  await expect.element(checkout).toHaveAttribute("aria-expanded", "true");
  await script.click();
  await expect.element(output).toBeVisible();
});

it("opens a skipped script in a reused worktree", async () => {
  await using screen = await render(
    setupCard({
      phase: "done",
      stages: [
        step("setup-script", {
          status: "skipped",
          detail: "stopped early",
          tail: ["Resolving packages"],
        }),
        step("agent", { status: "done" }),
      ],
    }),
  );
  await screen.getByRole("button", { name: /Worktree ready/ }).click();
  await screen.getByRole("button", { name: "Install dependencies, stopped early" }).click();
  await expect.element(screen.getByText("Resolving packages")).toBeVisible();
  await expect.element(screen.getByText("Path /repo/feature")).toBeVisible();
  await expect.element(screen.getByText("Start agent")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Start agent/ })).not.toBeInTheDocument();
});
