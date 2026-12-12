import type { ComponentProps, ReactNode } from "react";
import { SelectTrigger, SelectValue } from "../ui/select";

export function SettingsSelectTrigger({
  label,
  children,
  ref,
}: {
  label: string;
  children: ReactNode;
  ref?: ComponentProps<typeof SelectTrigger>["ref"];
}) {
  return (
    <SelectTrigger
      ref={ref}
      variant="ghost"
      size="comfortable"
      className="-mx-2 -my-1.5 w-[calc(100%+1rem)] @min-[32rem]/settings-row:w-56"
      aria-label={label}
    >
      <SelectValue className="@min-[32rem]/settings-row:text-end">
        <span className="block text-balance wrap-anywhere whitespace-normal">{children}</span>
      </SelectValue>
    </SelectTrigger>
  );
}
