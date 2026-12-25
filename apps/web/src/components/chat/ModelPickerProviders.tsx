import { Toolbar } from "@base-ui/react/toolbar";
import type { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { memo } from "react";
import { PlusIcon, StarIcon, StarFilledIcon } from "@supaterm/icons";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { ScrollArea } from "../ui/scroll-area";
import { observeResize } from "~/lib/observeResize";
import {
  isProviderInstancePickerReady,
  resolveProviderInstanceInitials,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { msg, T, useMessages } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";

function describeUnavailableInstance(
  entry: ProviderInstanceEntry,
  resolve: MessageResolver,
): string {
  const label = entry.displayName;
  // An unavailable instance (a driver this build lacks or the policy leaves out) says why instead.
  if ((!entry.enabled && entry.isAvailable) || entry.status === "disabled") {
    return resolve(msg`${{ label }}: Disabled in settings.`);
  }
  if (entry.status === "ready" && entry.isAvailable) {
    return label;
  }
  const message = entry.snapshot.message?.trim();
  if (message) {
    return resolve(
      entry.status === "error"
        ? msg`${{ label }}: Unavailable. ${{ message }}`
        : entry.status === "warning"
          ? msg`${{ label }}: Limited. ${{ message }}`
          : msg`${{ label }}: Not ready. ${{ message }}`,
    );
  }
  return resolve(
    entry.status === "error"
      ? msg`${{ label }}: Unavailable.`
      : entry.status === "warning"
        ? msg`${{ label }}: Limited.`
        : msg`${{ label }}: Not ready.`,
  );
}

const providerButtonClass =
  "relative flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-foreground/5 hover:text-foreground active:bg-foreground/10 aria-pressed:bg-foreground/9 aria-pressed:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:-outline-offset-2 pointer-coarse:size-11";

function revealProvider(element: HTMLDivElement | null) {
  const viewport = element?.closest("[data-slot=scroll-area-viewport]");
  if (!element?.parentElement || !viewport) return;
  return observeResize([viewport, element.parentElement], () => {
    if (viewport.scrollWidth > viewport.clientWidth) {
      element.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  });
}

const ProviderButton = memo(function ProviderButton(props: {
  entry: ProviderInstanceEntry;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  selected: boolean;
  disabledInstanceIds: ReadonlySet<ProviderInstanceId> | undefined;
  selectableUnavailableInstanceIds: ReadonlySet<ProviderInstanceId> | undefined;
  getDisabledInstanceTooltip: ((entry: ProviderInstanceEntry) => string) | undefined;
  messageResolver: MessageResolver;
  onSelectInstance: (instanceId: ProviderInstanceId | "favorites") => void;
}) {
  const isUnavailable = !isProviderInstancePickerReady(props.entry);
  const isContextDisabled = props.disabledInstanceIds?.has(props.entry.instanceId) ?? false;
  const unavailableSelectionIsReachable =
    props.selectableUnavailableInstanceIds?.has(props.entry.instanceId) ?? false;
  const isDisabled = (isUnavailable && !unavailableSelectionIsReachable) || isContextDisabled;
  const showInstanceBadge = shouldShowInstanceBadge(props.entry, props.instanceEntries);
  const tooltip = isUnavailable
    ? describeUnavailableInstance(props.entry, props.messageResolver)
    : isContextDisabled
      ? (props.getDisabledInstanceTooltip?.(props.entry) ?? props.entry.displayName)
      : props.entry.displayName;

  const button = (
    <Toolbar.Button
      className={cn(
        providerButtonClass,
        isDisabled && "opacity-50 cursor-not-allowed hover:bg-transparent",
      )}
      data-provider-accent-color={props.entry.accentColor}
      onClick={() => !isDisabled && props.onSelectInstance(props.entry.instanceId)}
      disabled={isDisabled}
      focusableWhenDisabled={!isDisabled}
      aria-pressed={props.selected}
      type="button"
      aria-label={tooltip}
    >
      <ProviderInstanceIcon
        driverKind={props.entry.driverKind}
        displayName={props.entry.displayName}
        accentColor={props.entry.accentColor}
        acpRegistryAgentId={props.entry.acpRegistryAgentId}
        acpRegistryIconUrl={props.entry.acpRegistryIconUrl}
        showBadge={showInstanceBadge}
        badgeText={
          showInstanceBadge
            ? resolveProviderInstanceInitials(props.entry, props.instanceEntries)
            : undefined
        }
        badgePlacement="overlap"
        size="compact"
        className="size-5"
        iconClassName="size-4.5"
        indicatorBackground="var(--popover)"
      />
    </Toolbar.Button>
  );

  const trigger = isDisabled ? <span className="block">{button}</span> : button;

  return (
    <div
      ref={props.selected ? revealProvider : undefined}
      data-model-picker-provider={props.entry.instanceId}
    >
      <Tooltip>
        <TooltipTrigger render={trigger} />
        <TooltipPopup side="top">{tooltip}</TooltipPopup>
      </Tooltip>
    </div>
  );
});

export const ModelPickerProviders = memo(function ModelPickerProviders(props: {
  selectedInstanceId: ProviderInstanceId | "favorites" | null;
  onSelectInstance: (instanceId: ProviderInstanceId | "favorites") => void;
  onFocusSearch: () => void;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  disabledInstanceIds?: ReadonlySet<ProviderInstanceId>;
  selectableUnavailableInstanceIds?: ReadonlySet<ProviderInstanceId>;
  getDisabledInstanceTooltip?: (entry: ProviderInstanceEntry) => string;
  onAddProvider?: () => void;
}) {
  const m = useMessages();
  return (
    <Toolbar.Root
      className="flex shrink-0 items-center gap-1 border-t border-border/70 bg-muted/30 px-1.5 py-1 in-data-[side=bottom]:order-first in-data-[side=bottom]:border-t-0 in-data-[side=bottom]:border-b"
      data-model-picker-providers
      aria-label={m(msg("Providers"))}
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const aboveSearch =
          event.currentTarget.closest("[data-side]")?.getAttribute("data-side") === "bottom";
        if (event.key === (aboveSearch ? "ArrowDown" : "ArrowUp")) {
          event.preventDefault();
          props.onFocusSearch();
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Toolbar.Button
              className={cn(providerButtonClass, "aria-pressed:text-warning")}
              onClick={() => props.onSelectInstance("favorites")}
              type="button"
              aria-label={m(msg("Favorites"))}
              aria-pressed={props.selectedInstanceId === "favorites"}
              data-model-picker-provider="favorites"
            >
              {props.selectedInstanceId === "favorites" ? (
                <StarFilledIcon className="size-4.5" aria-hidden />
              ) : (
                <StarIcon className="size-4.5" aria-hidden />
              )}
            </Toolbar.Button>
          }
        />
        <TooltipPopup side="top">
          <T>Favorites</T>
        </TooltipPopup>
      </Tooltip>
      <div className="mx-0.5 h-4 w-px shrink-0 bg-border" aria-hidden />
      <ScrollArea
        className="h-auto min-w-0 flex-1"
        viewportTabIndex={-1}
        hideScrollbars
        observeContent
        scrollFade
        onWheel={(event) => {
          if (event.deltaX || event.shiftKey || event.ctrlKey) return;
          event.currentTarget
            .querySelector("[data-slot=scroll-area-viewport]")
            ?.scrollBy({ left: event.deltaY });
        }}
      >
        <div className="flex w-max items-center gap-1">
          {props.instanceEntries.map((entry) => (
            <ProviderButton
              key={entry.instanceId}
              entry={entry}
              instanceEntries={props.instanceEntries}
              selected={props.selectedInstanceId === entry.instanceId}
              disabledInstanceIds={props.disabledInstanceIds}
              selectableUnavailableInstanceIds={props.selectableUnavailableInstanceIds}
              getDisabledInstanceTooltip={props.getDisabledInstanceTooltip}
              messageResolver={m}
              onSelectInstance={props.onSelectInstance}
            />
          ))}
        </div>
      </ScrollArea>
      {props.onAddProvider ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Toolbar.Button
                className={providerButtonClass}
                onClick={props.onAddProvider}
                type="button"
                aria-label={m(msg("Add provider"))}
              >
                <PlusIcon className="size-4.5" aria-hidden />
              </Toolbar.Button>
            }
          />
          <TooltipPopup side="top">
            <T>Add provider</T>
          </TooltipPopup>
        </Tooltip>
      ) : null}
    </Toolbar.Root>
  );
});
