import { ChevronDownIcon } from "@supaterm/icons";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "../ui/button";

export function SettingsMenuTrigger({
  label,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "variant" | "size" | "className" | "aria-label"> & {
  label: string;
  children: ReactNode;
}) {
  return (
    <Button
      {...props}
      variant="ghost-muted"
      size="comfortable"
      className="-mx-2 -my-1.5 max-w-[calc(100%+1rem)]"
    >
      <span className="sr-only">{label}: </span>
      <span className="min-w-0 truncate text-end font-normal">{children}</span>
      <span className="ms-0.5 -me-0.5 flex">
        <ChevronDownIcon aria-hidden className="size-3 opacity-50" />
      </span>
    </Button>
  );
}
