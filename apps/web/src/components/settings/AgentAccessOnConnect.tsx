import { useGT } from "gt-react";
import { Checkbox } from "../ui/checkbox";

export function AgentAccessOnConnect({
  source,
  disabled = false,
  checked,
  onChange,
}: {
  readonly source: string;
  readonly disabled?: boolean;
  readonly checked?: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const gt = useGT();
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm has-data-disabled:cursor-default">
      <Checkbox
        {...(checked === undefined ? { defaultChecked: true } : { checked })}
        disabled={disabled}
        onCheckedChange={onChange}
      />
      <span className="min-w-0 space-y-0.5">
        <span className="block font-medium wrap-anywhere">
          {gt`Share full access with agents on ${{ source }}`}
        </span>
        <span className="block text-xs text-muted-foreground">
          {gt`Only for full-access connections. Agents can work on the new machine even when this app is closed.`}
        </span>
      </span>
    </label>
  );
}
