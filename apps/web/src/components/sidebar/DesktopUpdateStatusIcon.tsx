import type { DesktopUpdateReleasesBehind } from "@supaterm/contracts/ipc";
import { CheckIcon, CircleArrowUpIcon, DownloadIcon, RotateCwIcon } from "@supaterm/icons";
import { cn } from "../../lib/utils";

const DOWNLOAD_PROGRESS_RADIUS = 14;
const DOWNLOAD_PROGRESS_CIRCUMFERENCE = 2 * Math.PI * DOWNLOAD_PROGRESS_RADIUS;

export type DesktopUpdateStatusIconState =
  | "available"
  | "downloading"
  | "downloaded"
  | "everything";

function normalizeDesktopUpdateDownloadPercent(percent: number | null): number {
  if (percent === null || !Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, percent));
}

export function ReleasesBehindBadge({
  releasesBehind: { count, atLeast },
}: {
  readonly releasesBehind: DesktopUpdateReleasesBehind;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute -top-0.5 left-5 flex h-3 min-w-3 items-center justify-center rounded-full px-0.5 text-4xs font-medium tabular-nums ring-2 ring-sidebar",
        count >= 5
          ? "bg-error-foreground text-background"
          : count >= 3
            ? "bg-update-warning text-black"
            : "bg-sidebar bg-linear-to-b from-sidebar-muted-foreground/15 to-sidebar-muted-foreground/15 text-sidebar-foreground",
      )}
    >
      {atLeast ? `${count}+` : count}
    </span>
  );
}

function DesktopUpdateAvailableIcon({ showMark }: { readonly showMark: boolean }) {
  return (
    <span className="relative grid size-4 place-items-center">
      <DownloadIcon className="size-4" />
      {showMark ? (
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-current ring-2 ring-sidebar"
        />
      ) : null}
    </span>
  );
}

function DesktopUpdateDownloadingIcon({ percent }: { readonly percent: number | null }) {
  const normalizedPercent = normalizeDesktopUpdateDownloadPercent(percent);
  const progressOffset = DOWNLOAD_PROGRESS_CIRCUMFERENCE * (1 - normalizedPercent / 100);

  return (
    <span className="relative grid size-8 place-items-center">
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 size-full -rotate-90"
        viewBox="0 0 32 32"
      >
        <circle
          cx="16"
          cy="16"
          r={DOWNLOAD_PROGRESS_RADIUS}
          fill="none"
          className="stroke-current/22"
          strokeWidth="1.5"
        />
        <circle
          cx="16"
          cy="16"
          r={DOWNLOAD_PROGRESS_RADIUS}
          fill="none"
          stroke="currentColor"
          strokeDasharray={DOWNLOAD_PROGRESS_CIRCUMFERENCE}
          strokeDashoffset={progressOffset}
          strokeLinecap="round"
          strokeWidth="1.5"
          className="transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none"
        />
      </svg>
      <DownloadIcon className="size-4" />
    </span>
  );
}

function DesktopUpdateDownloadedIcon({ showMark }: { readonly showMark: boolean }) {
  return (
    <span className="relative grid size-4 place-items-center">
      <RotateCwIcon className="size-4" />
      {showMark ? (
        <span className="absolute -right-1 -bottom-1 grid size-2.5 place-items-center rounded-full bg-foreground text-background ring-2 ring-background">
          <CheckIcon className="size-2" weight="bold" />
        </span>
      ) : null}
    </span>
  );
}

export function DesktopUpdateStatusIcon({
  downloadPercent,
  showMark,
  status,
}: {
  readonly downloadPercent?: number | null;
  readonly showMark: boolean;
  readonly status: DesktopUpdateStatusIconState;
}) {
  if (status === "available") return <DesktopUpdateAvailableIcon showMark={showMark} />;
  if (status === "downloading") {
    return <DesktopUpdateDownloadingIcon percent={downloadPercent ?? null} />;
  }
  if (status === "downloaded") return <DesktopUpdateDownloadedIcon showMark={showMark} />;
  return <CircleArrowUpIcon className="size-4" />;
}
