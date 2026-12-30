import type { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { memo } from "react";
import { CheckIcon, StarIcon } from "@supaterm/icons";
import { getDisplayModelName, getProviderRowLabel } from "./providerIconUtils";
import { ComboboxItem } from "../ui/combobox";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Kbd } from "../ui/kbd";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { modelPickerModelKey } from "./modelPickerKeys";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { useGT, T } from "gt-react";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export const ModelListRow = memo(function ModelListRow(props: {
  index: number;
  slug: string;
  name: string;
  subProvider?: string | undefined;
  /** Off under a heading that already names the sub-provider. */
  showSubProvider: boolean;
  instanceId: ProviderInstanceId;
  driverKind: ProviderDriverKind;
  providerDisplayName: string;
  providerAccentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  isFavorite: boolean;
  isSelected: boolean;
  view: "favorites" | "search" | "provider";
  showNewBadge?: boolean;
  unavailable?: boolean;
  notice?: string | undefined;
  jumpLabel?: string | null;
  disabledReason?: string | null;
  onToggleFavorite: (instanceId: ProviderInstanceId, slug: string) => void;
}) {
  const gt = useGT();
  const name = getDisplayModelName(props);
  const providerLabel = getProviderRowLabel(props.providerDisplayName, props.subProvider);
  const row = (
    <ComboboxItem
      variant="plain"
      index={props.index}
      value={modelPickerModelKey(props.instanceId, props.slug)}
      disabled={Boolean(props.disabledReason)}
      className={cn(
        "group relative min-h-(--row-height)! w-full !min-w-0 max-w-full cursor-pointer",
        props.disabledReason &&
          "data-disabled:pointer-events-auto data-disabled:cursor-not-allowed",
      )}
    >
      {props.view !== "provider" && (
        <ProviderInstanceIcon
          driverKind={props.driverKind}
          displayName={props.providerDisplayName}
          accentColor={props.providerAccentColor}
          acpRegistryAgentId={props.acpRegistryAgentId}
          acpRegistryIconUrl={props.acpRegistryIconUrl}
          className="size-4"
          iconClassName="size-4"
        />
      )}
      <div className="min-w-0 flex-1 text-left">
        <div className="flex min-w-0 items-center gap-2">
          <span className="sr-only">
            {name} · {providerLabel}
          </span>
          <MiddleTruncate aria-hidden value={name} tail={6} />
          {props.view !== "provider" || props.subProvider ? (
            <span
              aria-hidden
              className="flex min-w-0 max-w-[38%] items-center text-xs text-muted-foreground"
            >
              <MiddleTruncate value={providerLabel} tail={3} />
            </span>
          ) : null}
          {props.showNewBadge ? (
            <span
              className="shrink-0 rounded border border-update/35 bg-update/15 px-0.5 py-px text-3xs font-bold uppercase leading-none tracking-wide text-update-foreground"
              aria-label={gt`New model`}
            >
              {gt({ context: "badge on a newly added model" })`New`}
            </span>
          ) : null}
          {props.unavailable ? (
            <Badge variant="outline" size="sm">
              <T context="badge on a model that cannot be selected">Unavailable</T>
            </Badge>
          ) : null}
        </div>
        {props.showSubProvider && props.subProvider ? (
          <div dir="auto" className="truncate text-xs leading-snug text-muted-foreground/70">
            {props.subProvider}
          </div>
        ) : null}
        {props.notice ? (
          <div
            className="mt-1 text-xs font-normal leading-snug text-muted-foreground wrap-break-word"
            dir={textDirection(props.notice)}
          >
            {props.notice}
          </div>
        ) : null}
      </div>

      <div className="ms-auto flex shrink-0 items-center gap-1">
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              onClick={(event) => {
                event.stopPropagation();
                props.onToggleFavorite(props.instanceId, props.slug);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") event.stopPropagation();
              }}
              disabled={Boolean(props.disabledReason)}
              aria-label={props.isFavorite ? gt`Remove from favorites` : gt`Add to favorites`}
            >
              <StarIcon
                weight={props.isFavorite ? "fill" : "regular"}
                className={cn(
                  "size-3.5",
                  props.isFavorite && "text-warning",
                  (!props.isFavorite || props.view === "favorites") &&
                    "pointer-fine:opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100 in-focus-visible:opacity-100",
                )}
              />
            </Button>
          }
          label={props.isFavorite ? gt`Remove from favorites` : gt`Add to favorites`}
          align="center"
        />
        {props.jumpLabel ? <Kbd variant="plain">{props.jumpLabel}</Kbd> : null}
        <span className="flex size-3.5 shrink-0 items-center justify-center">
          {props.isSelected ? (
            <CheckIcon className="size-3.5 text-foreground" weight="bold" aria-hidden />
          ) : null}
        </span>
      </div>
    </ComboboxItem>
  );

  if (!props.disabledReason) {
    return row;
  }

  return (
    <SharedTooltipTrigger
      render={row}
      label={props.disabledReason}
      side="left"
      align="center"
      disabled={false}
    />
  );
});
