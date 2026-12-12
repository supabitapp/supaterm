import { SelectTrigger, SelectValue } from "../ui/select";

export function GeneralSettingsSelectTrigger({
  label,
  children,
}: {
  label: string;
  children: string;
}) {
  return (
    <SelectTrigger
      variant="ghost"
      size="comfortable"
      className="-mx-2 -my-1.5 w-[calc(100%+1rem)] @min-[32rem]/settings-row:w-56"
      aria-label={label}
    >
      <SelectValue className="@min-[32rem]/settings-row:text-end">{children}</SelectValue>
    </SelectTrigger>
  );
}
