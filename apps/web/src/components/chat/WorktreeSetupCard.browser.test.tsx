import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { pendingWorktreeSetupStage } from "@supaterm/contracts/worktreeSetup";
import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { WorktreeSetupCard } from "./WorktreeSetupCard";

it.each(["done", "failed"] as const)(
  "reopens setup steps when the script is %s",
  async (status) => {
    const failure =
      "Could not start the setup command because the configured working directory no longer exists";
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
              status,
              detail: status === "failed" ? failure : null,
              startedAt,
              endedAt,
              tail: status === "failed" ? [] : ["Installed 42 packages"],
            },
          ],
        }}
      />,
    );
    const summary = screen.getByRole("button", { name: /Worktree ready/ });
    await expect.element(summary).toHaveAttribute("aria-expanded", "false");
    await summary.click();
    await expect.element(screen.getByText("Check out files")).toBeVisible();
    const output = screen.getByText(status === "failed" ? failure : "Installed 42 packages");
    const script = screen.getByRole("button", { name: "Install dependencies" });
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
