import type { PeerLinkHealth } from "@supaterm/client-runtime/state/peerLinks";
import { AlarmClockIcon, TriangleAlertIcon, XIcon } from "@supaterm/icons";
import { useGT, plural, part } from "gt-react";
import { cn } from "~/lib/utils";

export function healthTone(health: PeerLinkHealth): string {
  if (health.kind === "expired" || health.kind === "failing") return "text-destructive";
  if (health.kind === "unreachable") return "text-muted-foreground";
  return health.expiresInDays === null ? "text-muted-foreground" : "text-warning";
}

export function healthLabel(health: PeerLinkHealth, gt: ReturnType<typeof useGT>): string {
  switch (health.kind) {
    case "expired":
      return gt({ context: "status of a link between two machines" })`Expired`;
    case "unreachable":
      return gt`Not answering`;
    case "failing":
      return gt({ context: "status of a link between two machines" })`Failing`;
    case "reachable":
      return health.expiresInDays === null
        ? gt`Reachable`
        : gt`${plural(
            { days: health.expiresInDays },
            {
              one: part`Expires in ${{ days: health.expiresInDays }} day`,
              other: part`Expires in ${{ days: health.expiresInDays }} days`,
            },
          )}`;
  }
}

export function HealthGlyph({ health }: { health: PeerLinkHealth }) {
  const tone = healthTone(health);
  if (health.kind === "expired") return <XIcon aria-hidden className={cn("size-3", tone)} />;
  if (health.kind === "failing") {
    return <TriangleAlertIcon aria-hidden className={cn("size-3", tone)} />;
  }
  if (health.kind === "unreachable") {
    return <span aria-hidden className="size-2 rounded-full border border-muted-foreground" />;
  }
  return health.expiresInDays === null ? (
    <span aria-hidden className="size-2 rounded-full bg-success forced-colors:border-4" />
  ) : (
    <AlarmClockIcon aria-hidden className={cn("size-3", tone)} />
  );
}
