import { cn } from "../../lib/utils";

export type ThreadDetailsMeterTone = "error" | "warning" | null;

export function ThreadDetailsMeter({
  percent,
  tone,
}: {
  readonly percent: number;
  readonly tone: ThreadDetailsMeterTone;
}) {
  return (
    <span
      aria-hidden
      className="block h-1 w-8 overflow-hidden rounded-full bg-muted-foreground/24 forced-colors:outline"
    >
      <span
        className={cn(
          "block h-full rounded-full forced-colors:bg-[Highlight]!",
          tone === "error"
            ? "bg-error"
            : tone === "warning"
              ? "bg-warning"
              : "bg-muted-foreground/72",
        )}
        style={{ width: `${percent}%` }}
      />
    </span>
  );
}
