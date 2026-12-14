import { cn } from "../../lib/utils";

export type ThreadDetailsMeterTone = "error" | "warning" | null;

export function ThreadDetailsMeter({
  percent,
  tone,
  className,
}: {
  readonly percent: number;
  readonly tone: ThreadDetailsMeterTone;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "block h-1 overflow-hidden rounded-full bg-muted-foreground/24 forced-colors:outline",
        className,
      )}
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
