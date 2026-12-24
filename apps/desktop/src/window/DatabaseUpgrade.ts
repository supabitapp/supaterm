import type {
  DatabaseMigrationProgress,
  DesktopDatabaseMigrationProgress,
} from "@supaterm/contracts/server";
import { compactSteps } from "@supaterm/shared/databaseMigrationLog";
import { msg } from "gt-i18n";
import { m } from "../i18n/messages.ts";

export function describeDatabaseUpgrade(
  progress: DatabaseMigrationProgress,
): DesktopDatabaseMigrationProgress {
  if (progress.reclaimStartedAt === undefined) return progress;
  const step = compactSteps[progress.current - 1];
  if (!step || progress.total !== compactSteps.length) return progress;
  const stages = {
    "prune-events": msg("Cleaning up old data…"),
    vacuum: msg("Rebuilding the database…"),
    "rebuild-search": msg("Rebuilding the search index…"),
    checkpoint: msg("Finishing up…"),
  };
  return {
    ...progress,
    cleanup: {
      title: m(msg("Freeing up disk space")),
      description: m(msg("This one-time update lets Supaterm reclaim unused space automatically.")),
      stage: m(stages[step]),
      counter: m(
        msg`Step ${{ step: String(progress.current) }} of ${{ total: String(progress.total) }}`,
      ),
      hint: m(msg("Keep Supaterm open")),
    },
  };
}
