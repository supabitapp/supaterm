import { AuthMcpClientAccess } from "@supaterm/contracts/auth";
import { useId } from "react";

import { accessConfig } from "../auth/ConnectAgentSurface";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { T, useMessages } from "gt-react";

/** What agents here may do in an environment being linked, with what that does not allow. */
export function LinkAccessPicker({
  value,
  onChange,
  disabled = false,
  forWriting = false,
}: {
  readonly value: AuthMcpClientAccess;
  readonly onChange: (access: AuthMcpClientAccess) => void;
  readonly disabled?: boolean;
  readonly forWriting?: boolean;
}) {
  const m = useMessages();
  const labelId = useId();
  const selected = accessConfig[value];
  return (
    <div className="grid gap-1.5">
      <Label id={labelId} render={<span />}>
        <T>What agents here may do there</T>
      </Label>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) onChange(next as AuthMcpClientAccess);
        }}
      >
        <SelectTrigger aria-labelledby={labelId}>
          <SelectValue>
            <span className="flex items-center gap-2">
              <selected.icon aria-hidden className="size-4" />
              {m(selected.label)}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {AuthMcpClientAccess.literals
            .filter((option) => !forWriting || option !== "read-only")
            .map((option) => {
              const { label, description, icon: Icon } = accessConfig[option];
              return (
                <SelectItem key={option} value={option} hideIndicator>
                  <span className="grid min-w-0 gap-0.5 py-0.5">
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                      {m(label)}
                    </span>
                    <span className="text-xs leading-4 text-muted-foreground">
                      {m(description)}
                    </span>
                  </span>
                </SelectItem>
              );
            })}
        </SelectPopup>
      </Select>
      <p className="text-xs text-muted-foreground">
        {m(selected.description)}{" "}
        <T>
          An agent never gets more access there than its own mode here. Below full access, it can
          change only threads this link started, not that machine's own threads, projects or
          settings.
        </T>
      </p>
    </div>
  );
}
