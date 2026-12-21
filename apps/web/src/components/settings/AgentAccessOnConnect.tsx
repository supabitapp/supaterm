import type { EnvironmentId } from "@supaterm/contracts";
import { useGT } from "gt-react";
import type { prepareLinkOnConnect } from "~/state/linkOnConnect";
import { Checkbox } from "../ui/checkbox";
import { toastManager } from "../ui/toast";

export function AgentAccessOnConnect({
  source,
  disabled,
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
        disabled={disabled ?? false}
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

export function useConnectionNotice() {
  const gt = useGT();
  return async (targetId: EnvironmentId, link: ReturnType<typeof prepareLinkOnConnect>) => {
    const outcome = await link?.(targetId);
    toastManager.add({
      type: outcome === "failed" ? "warning" : "success",
      title: gt`Environment connected`,
      description:
        outcome === "failed"
          ? gt`Could not set up agent access. Try again in the environment’s Permissions.`
          : gt`The environment is saved and will reconnect on app startup.`,
    });
  };
}
