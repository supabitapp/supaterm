import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { pendingWorktreeSetupStage } from "@supaterm/contracts/worktreeSetup";
import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { WorktreeSetupCard } from "./WorktreeSetupCard";

it("reopens completed setup steps and script output from the summary", async () => {
  const startedAt = "2026-01-01T00:00:00.000Z";
  const endedAt = "2026-01-01T00:00:12.000Z";
  await using screen = await render(
    <WorktreeSetupCard
      environmentId={EnvironmentId.make("local")}
      threadRef={null}
      onCancel={null}
      onSkipWorktree={null}
      onSkipScript={null}
      onOpenTerminal={null}
      embedded
      snapshot={{
        threadId: ThreadId.make("setup"),
        sequence: 4,
        phase: "done",
        startedAt,
        endedAt,
        branch: "feature",
        baseRef: "main",
        worktreePath: "/repo/feature",
        error: null,
        setupScript: { name: "Install dependencies", command: "vp i", terminalId: "setup" },
        stages: [
          { ...pendingWorktreeSetupStage("checkout"), status: "done", startedAt, endedAt },
          {
            ...pendingWorktreeSetupStage("setup-script"),
            status: "done",
            startedAt,
            endedAt,
            tail: ["Installed 42 packages"],
          },
        ],
      }}
    />,
  );
  const summary = screen.getByRole("button", { name: /Worktree ready/ });
  await expect.element(summary).toHaveAttribute("aria-expanded", "false");
  await summary.click();
  await expect.element(screen.getByText("Check out files")).toBeVisible();
  await expect.element(screen.getByText("Installed 42 packages")).toBeVisible();
  await summary.click();
  await expect.element(summary).toHaveAttribute("aria-expanded", "false");
});
