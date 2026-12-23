import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { XIcon } from "@supaterm/icons";
import { useGT } from "gt-react";

import type { PendingDraftCheckout } from "~/lib/newDraftWorkspace";
import { ComposerContextLabel } from "./ComposerContextLabel";
import { ComposerControl } from "./chat/ComposerControl";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { Spinner } from "./ui/spinner";

export function DraftCheckoutStatus({
  checkout,
  onCancelled,
}: {
  checkout: PendingDraftCheckout;
  onCancelled?: (() => void) | undefined;
}) {
  const gt = useGT();
  const { reference, cancel } = checkout;
  const number = /^\d+$/.test(reference)
    ? reference
    : sourceControlClients.parseChangeRequestUrl(reference)?.link.number.toString();
  const label = number === undefined ? gt`Checking out...` : gt`Checking out #${{ number }}`;
  return (
    <div className="flex min-w-0 items-center" data-composer-context-control>
      <SharedTooltipTrigger
        render={
          <span
            role="status"
            className="inline-flex h-7 min-w-0 items-center gap-1 px-1.75 text-sm sm:h-6 sm:text-xs"
          />
        }
        side="top"
        label={label}
      >
        <Spinner size="xs" className="shrink-0" aria-hidden="true" />
        <ComposerContextLabel>{label}</ComposerContextLabel>
      </SharedTooltipTrigger>
      {cancel ? (
        <SharedTooltipTrigger
          render={
            <ComposerControl
              size="xs"
              iconOnly
              aria-label={gt`Cancel checkout`}
              onClick={() => {
                cancel();
                onCancelled?.();
              }}
            />
          }
          side="top"
          label={gt`Cancel checkout`}
        >
          <XIcon className="size-3" />
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}
