import { cn } from "~/lib/utils";

export function SupatermIcon({ className }: { className: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "bg-current [mask-image:url(/bolt.svg)] mask-contain mask-no-repeat",
        className,
      )}
    />
  );
}
