import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId, RuntimeRequestId } from "@supaterm/contracts/baseSchemas";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
} from "@supaterm/contracts/providerPolicy";
import { PROJECT_APPROVAL_LABEL } from "@supaterm/client-runtime/state/thread-requests";
import { memo } from "react";
import { EllipsisIcon, TriangleAlertIcon } from "@supaterm/icons";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { DEFAULT_APPROVAL_OPTIONS } from "./approvalOptions";
import { composerFloatingLayerProps } from "./composerEventScope";
import { useGT, useMessages } from "gt-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useEnvironmentScope } from "../../state/session";

interface ComposerPendingApprovalActionsProps {
  environmentId: EnvironmentId;
  requestId: RuntimeRequestId;
  isResponding: boolean;
  canRespond: boolean;
  disabled?: boolean;
  options?: ReadonlyArray<ProviderApprovalOption> | undefined;
  onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}

export const ComposerPendingApprovalActions = memo(function ComposerPendingApprovalActions({
  environmentId,
  requestId,
  isResponding,
  canRespond,
  disabled = false,
  options: providerOptions,
  onRespondToApproval,
}: ComposerPendingApprovalActionsProps) {
  const gt = useGT();
  const m = useMessages();
  const canRememberApproval = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  // Provider options carry server-authored labels; only the built-in defaults are translated.
  const options: ReadonlyArray<ProviderApprovalOption> =
    providerOptions ??
    DEFAULT_APPROVAL_OPTIONS.map((option) => ({ ...option, label: m(option.label) }));
  const primaryOptions = options.filter(
    (option) => option.decision === "decline" || option.decision === "accept",
  );
  const moreOptions = options.filter(
    (option) =>
      option.decision !== "decline" &&
      option.decision !== "accept" &&
      (option.scope !== "project" || canRememberApproval),
  );
  const unavailable = disabled || isResponding || !canRespond;

  return (
    <>
      {primaryOptions.map((option) => {
        const buttonProps = {
          disabled: unavailable,
          "aria-description": option.warning,
          onClick: () => {
            if (!unavailable) {
              void onRespondToApproval(requestId, option.decision);
            }
          },
        };
        const content = (
          <>
            {option.warning ? <TriangleAlertIcon className="size-3 shrink-0" /> : null}
            <span>{option.label}</span>
          </>
        );
        const button = (
          <Button
            key={option.decision}
            {...buttonProps}
            size="sm-multiline"
            variant={option.decision === "accept" ? "default" : "outline"}
          >
            {content}
          </Button>
        );
        return option.warning ? (
          <SharedTooltipTrigger key={option.decision} render={button} label={option.warning} />
        ) : (
          button
        );
      })}
      {moreOptions.length > 0 ? (
        <Menu>
          <MenuTrigger
            disabled={unavailable}
            render={
              <Button size="icon-sm" variant="outline" aria-label={gt`More approval options`} />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup {...composerFloatingLayerProps} side="top" align="end" width="content">
            {moreOptions.map((option) => {
              const item = (
                <MenuItem
                  key={option.decision}
                  disabled={unavailable}
                  aria-description={option.warning}
                  onClick={() => {
                    if (!unavailable) void onRespondToApproval(requestId, option.decision);
                  }}
                >
                  {option.warning ? <TriangleAlertIcon className="size-3 text-warning" /> : null}
                  <span className="min-w-0 whitespace-normal wrap-break-word">
                    {option.scope === "project" ? m(PROJECT_APPROVAL_LABEL) : option.label}
                  </span>
                </MenuItem>
              );
              return option.warning ? (
                <SharedTooltipTrigger key={option.decision} render={item} label={option.warning} />
              ) : (
                item
              );
            })}
          </MenuPopup>
        </Menu>
      ) : null}
    </>
  );
});
