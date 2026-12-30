import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import { ANTIGRAVITY_DEFAULT_MODEL } from "@supaterm/contracts/model";
import type { ProviderInstanceId, ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import { RegistryContext } from "@effect/atom-react";
import { T, useGT, plural, part } from "gt-react";
import {
  createContext,
  memo,
  startTransition,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { Badge } from "../ui/badge";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { TooltipShortcutLabel } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { OpenPopupRegistration } from "../ui/open-popups";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { ModelPickerContent, resolveModelPickerSelectedModel } from "./ModelPickerContent";
import { retainedModelWhileProviderLocked } from "./ProviderModelPicker.logic";
import { ChatGptSharingControl } from "./ChatGptSharingControl";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ModelEsque, getDisplayModelName, getTriggerDisplayModelName } from "./providerIconUtils";
import {
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
  resolveProviderInstanceInitials,
} from "../../providerInstances";
import {
  ComposerControl,
  ComposerControlChevron,
  type ComposerControlSize,
} from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import { shortcutLabelForCommand } from "../../keybindings";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useGT, T, plural, part } from "gt-react";
import { BackgroundThreadContext } from "./backgroundThread";

const preparedDocuments = new WeakSet<Document>();

/** Holds the page still behind the open picker; its lifetime is the popup element's. */
function lockBackgroundScroll(popup: HTMLElement | null) {
  if (!popup) return;
  const ownerDocument = popup.ownerDocument;
  const ownerWindow = ownerDocument.defaultView ?? window;
  const { documentElement, body } = ownerDocument;
  const previousDocumentOverscrollBehavior = documentElement.style.overscrollBehavior;
  const previousBodyOverflow = body.style.overflow;
  const previousBodyPaddingRight = body.style.paddingRight;
  const scrollbarWidth = ownerWindow.innerWidth - documentElement.clientWidth;

  documentElement.style.overscrollBehavior = "contain";
  body.style.overflow = "hidden";
  if (scrollbarWidth > 0) {
    body.style.paddingRight = `${scrollbarWidth}px`;
  }

  const shouldAllowOverlayScroll = (target: EventTarget | null) => {
    return isElementOfAnyWindow(target) && target.closest("[data-model-picker-content]");
  };
  const preventBackgroundWheel = (event: WheelEvent) => {
    if (shouldAllowOverlayScroll(event.target)) {
      return;
    }
    event.preventDefault();
  };
  const preventBackgroundTouchMove = (event: TouchEvent) => {
    if (shouldAllowOverlayScroll(event.target)) {
      return;
    }
    event.preventDefault();
  };

  ownerDocument.addEventListener("wheel", preventBackgroundWheel, {
    capture: true,
    passive: false,
  });
  ownerDocument.addEventListener("touchmove", preventBackgroundTouchMove, {
    capture: true,
    passive: false,
  });

  return () => {
    ownerDocument.removeEventListener("wheel", preventBackgroundWheel, { capture: true });
    ownerDocument.removeEventListener("touchmove", preventBackgroundTouchMove, { capture: true });
    documentElement.style.overscrollBehavior = previousDocumentOverscrollBehavior;
    body.style.overflow = previousBodyOverflow;
    body.style.paddingRight = previousBodyPaddingRight;
  };
}

export const ProviderModelPicker = memo(function ProviderModelPicker(props: {
  environmentId: EnvironmentId | null;
  workspaceCwd?: string | null;
  activeInstanceId: ProviderInstanceId;
  model: string;
  selectedModels?: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>;
  onToggleModel?: (instanceId: ProviderInstanceId, model: string) => void;
  lockedProvider: ProviderDriverKind | null;
  lockedContinuationGroupKey?: string | null;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings?: ResolvedKeybindingsConfig;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  activeProviderIconClassName?: string;
  instanceIndicatorBackground?: string;
  size?: ComposerControlSize;
  compact?: boolean;
  isComposerOwned?: boolean;
  disabled?: boolean;
  terminalOpen?: boolean;
  open?: boolean;
  triggerClassName?: string;
  triggerLabel?: string;
  /** The setting this model is for; screen readers hear it before the model. */
  settingLabel?: string;
  onOpenChange?: (open: boolean) => void;
  onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  onAddProvider?: () => void;
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
  onInstanceModelChange: (instanceId: ProviderInstanceId, model: string) => void;
}) {
  const gt = useGT();
  const composerFloatingLayerProps = useComposerMenuProps();
  const [uncontrolledIsMenuOpen, setUncontrolledIsMenuOpen] = useState(false);
  const isMenuOpen = props.open ?? uncontrolledIsMenuOpen;
  const registry = useContext(RegistryContext);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshModelCatalog = useEffectEvent(() => {
    const environmentId = props.environmentId;
    if (environmentId === null) return;
    // An older server drops the field and probes every provider.
    const config = registry.get(serverEnvironment.configValueAtom(environmentId));
    if (config?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProviders({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- asks the server for newly released models on every open; a parent, a keybinding or the palette can open the picker, so no one handler sees them all
  useEffect(() => {
    if (isMenuOpen) refreshModelCatalog();
  }, [isMenuOpen]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const openedOnPress = useRef(false);
  const popupRef = useRef<HTMLDivElement | null>(null);
  // Touch opens on the popup itself so the on-screen keyboard stays down until the search is tapped.
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const size = props.size ?? "sm";
  const [preparation, setPreparation] = useState<
    | "idle"
    | "done"
    | {
        instanceId: ProviderInstanceId;
        model: string;
        options: typeof props.modelOptionsByInstance;
        environmentId: EnvironmentId | null;
        lockedProvider: ProviderDriverKind | null;
      }
  >("idle");
  const preparing = typeof preparation === "object";
  if (docked && isMenuOpen && preparation !== "done") {
    setPreparation("done");
  } else if (
    preparing &&
    (props.disabled ||
      !docked ||
      preparation.environmentId !== props.environmentId ||
      preparation.lockedProvider !== props.lockedProvider ||
      preparation.instanceId !== props.activeInstanceId ||
      preparation.model !== props.model ||
      preparation.options !== props.modelOptionsByInstance)
  ) {
    setPreparation("idle");
  }

  const preparePicker = () => {
    const {
      activeInstanceId: instanceId,
      model,
      modelOptionsByInstance: options,
      environmentId,
      lockedProvider,
    } = props;
    startTransition(() =>
      setPreparation({ instanceId, model, options, environmentId, lockedProvider }),
    );
  };
  const background = useContext(BackgroundThreadContext);
  const canPrepare = docked && !props.disabled && !isMenuOpen && preparation !== "done";
  const prepareWhileIdle = useEffectEvent(() => {
    if (canPrepare && preparation === "idle") preparePicker();
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- spend idle time once on the first visible composer, then only on mouse approach
  useEffect(() => {
    const trigger = triggerRef.current;
    const form = trigger?.form;
    const view = form?.ownerDocument.defaultView;
    if (!canPrepare || !trigger || !form || !view?.requestIdleCallback) return;
    const doc = trigger.ownerDocument;
    let idle: number | undefined;
    if (!background && !isCoarsePointer && !preparedDocuments.has(doc)) {
      idle = view.requestIdleCallback(() => {
        if (preparedDocuments.has(doc) || !trigger.checkVisibility({ visibilityProperty: true }))
          return;
        preparedDocuments.add(doc);
        prepareWhileIdle();
      });
    }
    const leave = () => {
      if (idle !== undefined) view.cancelIdleCallback(idle);
      setPreparation("idle");
    };
    const enter = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.buttons !== 0) return;
      if (isElementOfAnyWindow(event.target) && trigger.contains(event.target)) return;
      if (idle === undefined) idle = view.requestIdleCallback(() => prepareWhileIdle());
      form.addEventListener("pointerleave", leave, { once: true });
    };
    form.addEventListener("pointerover", enter, { once: true });
    return () => {
      if (idle !== undefined) view.cancelIdleCallback(idle);
      form.removeEventListener("pointerover", enter);
      form.removeEventListener("pointerleave", leave);
    };
  }, [canPrepare, background, isCoarsePointer]);

  const activeEntry =
    props.instanceEntries.find((entry) => entry.instanceId === props.activeInstanceId) ?? null;

  const activeInstanceId = props.activeInstanceId;
  const selectedInstanceOptions = props.modelOptionsByInstance.get(activeInstanceId) ?? [];
  const selectedModel =
    resolveModelPickerSelectedModel({
      driverKind: activeEntry?.driverKind,
      model: props.model,
      options: selectedInstanceOptions,
    }) ??
    retainedModelWhileProviderLocked(activeEntry, props.model) ??
    (activeEntry?.driverKind === "opencode" || activeEntry?.driverKind === "antigravity"
      ? undefined
      : selectedInstanceOptions[0]);
  const triggerTitle = selectedModel
    ? getTriggerDisplayModelName(selectedModel, activeEntry?.driverKind)
    : props.model === ANTIGRAVITY_DEFAULT_MODEL
      ? gt`Choose model`
      : props.model || gt`Choose model`;
  const withUnavailable = (model: string, isUnavailable: boolean | undefined) =>
    isUnavailable ? gt`${{ model }} (Unavailable)` : model;
  const triggerLabel = selectedModel
    ? withUnavailable(getDisplayModelName(selectedModel), selectedModel.isUnavailable)
    : triggerTitle;
  const showInstanceBadge =
    activeEntry !== null && shouldShowInstanceBadge(activeEntry, props.instanceEntries);
  const instanceBadgeText =
    activeEntry !== null && showInstanceBadge
      ? resolveProviderInstanceInitials(activeEntry, props.instanceEntries)
      : undefined;

  // Base UI otherwise waits a frame, during which the composer can receive the first keystroke.
  const focusSearchOnOpen = () => {
    const popup = popupRef.current;
    if (popup && !popup.contains(popup.ownerDocument.activeElement)) {
      searchInputRef.current?.focus({ preventScroll: true });
    }
    return false;
  };

  const setIsMenuOpen = (open: boolean) => {
    props.onOpenChange?.(open);
    if (props.open === undefined) {
      setUncontrolledIsMenuOpen(open);
    }
  };

  const handleInstanceModelChange = (instanceId: ProviderInstanceId, model: string) => {
    if (props.disabled) return;
    props.onInstanceModelChange(instanceId, model);
    setIsMenuOpen(false);
  };

  const shortcutLabel = props.keybindings
    ? shortcutLabelForCommand(props.keybindings, "modelPicker.toggle")
    : null;
  const selectedEntries = props.selectedModels?.map((selection) => {
    const entry = props.instanceEntries.find(
      (candidate) => candidate.instanceId === selection.instanceId,
    );
    const model = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: props.modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    return {
      ...selection,
      entry,
      label: model
        ? withUnavailable(getTriggerDisplayModelName(model, entry?.driverKind), model.isUnavailable)
        : selection.model,
      fullLabel: model
        ? withUnavailable(getDisplayModelName(model), model.isUnavailable)
        : selection.model,
    };
  });
  const multipleLabel = selectedEntries
    ? selectedEntries.length === 0
      ? gt`Choose models`
      : selectedEntries.length > 2
        ? gt`${plural(
            { count: selectedEntries.length - 2 },
            {
              one: part`${{
                models: selectedEntries
                  .slice(0, 2)
                  .map((selection) => selection.label)
                  .join(", "),
              }}, ${{ count: selectedEntries.length - 2 }} more`,
              other: part`${{
                models: selectedEntries
                  .slice(0, 2)
                  .map((selection) => selection.label)
                  .join(", "),
              }}, ${{ count: selectedEntries.length - 2 }} more`,
            },
          )}`
        : selectedEntries.map((selection) => selection.label).join(", ")
    : undefined;
  const allModelNames = selectedEntries
    ? selectedEntries.map((selection) => selection.fullLabel).join(", ") || gt`Choose models`
    : undefined;
  preparing = { preparing };

  return (
    <Popover
      open={isMenuOpen}
      onOpenChange={(open) => {
        if (props.disabled) {
          setIsMenuOpen(false);
          return;
        }
        setIsMenuOpen(open);
      }}
    >
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            onPointerEnter={(event) => {
              if (
                canPrepare &&
                preparation === "idle" &&
                event.buttons === 0 &&
                event.pointerType === "mouse"
              ) {
                preparePicker();
              }
            }}
            onPointerLeave={() => {
              if (docked && preparation !== "done") setPreparation("idle");
            }}
            onPointerDown={(event) => {
              openedOnPress.current =
                docked &&
                !isMenuOpen &&
                !props.disabled &&
                event.pointerType === "mouse" &&
                event.button === 0 &&
                // Virtual clicks can send a mouse pointerdown without a physical press.
                event.buttons === 1 &&
                event.pressure > 0 &&
                !event.ctrlKey;
              if (!openedOnPress.current) return;
              // In a short window the popup opens under the cursor, and a release there would pick a model.
              event.currentTarget.setPointerCapture(event.pointerId);
              // Let the search field take focus without an intervening focus on the trigger.
              event.preventDefault();
              setIsMenuOpen(true);
            }}
            onClick={(event) => {
              // Ignore the release of the opening mouse press, but keep keyboard and shortcut clicks.
              if (event.detail > 0 && openedOnPress.current) {
                openedOnPress.current = false;
                event.preventBaseUIHandler();
                return;
              }
              if (!isMenuOpen || !docked) return;
              const target = takeOpenTarget(triggerRef.current);
              if (!target) return;
              // A shortcut aimed at the open picker moves within it instead of closing it.
              event.preventBaseUIHandler();
              openTarget(target);
            }}
            render={
              <ComposerControl
                ref={triggerRef}
                aria-label={[
                  props.settingLabel
                    ? gt`${{ label: props.settingLabel }}: ${{ value: chosenLabel }}`
                    : chosenLabel,
                  props.triggerDetail,
                ]
                  .filter(Boolean)
                  .join(", ")}
                size={size}
                data-chat-provider-model-picker="true"
                data-composer-shortcut={props.triggerShortcuts}
                className={cn(
                  "min-w-0 shrink justify-between whitespace-nowrap",
                  props.compact
                    ? "max-w-42 shrink-0"
                    : !props.isComposerOwned && "max-w-48 sm:max-w-56",
                  props.triggerClassName,
                )}
                disabled={props.disabled}
              />
            }
          />
        }
        label={
          <TooltipShortcutLabel shortcut={shortcutLabel}>
            {props.triggerLabel ?? allModelNames ?? triggerLabel}
          </TooltipShortcutLabel>
        }
        side="top"
      >
        <span
          className={cn("flex min-w-0 flex-1 items-center", size === "xs" ? "gap-1" : "gap-1.5")}
        >
          {selectedEntries && props.triggerLabel === undefined ? (
            <span className="flex shrink-0 items-center -space-x-1" aria-hidden="true">
              {selectedEntries
                .slice(0, 3)
                .map((selection) =>
                  selection.entry ? (
                    <ProviderInstanceIcon
                      key={`${selection.instanceId}:${selection.model}`}
                      driverKind={selection.entry.driverKind}
                      displayName={selection.entry.displayName}
                      accentColor={selection.entry.accentColor}
                      acpRegistryAgentId={selection.entry.acpRegistryAgentId}
                      acpRegistryIconUrl={selection.entry.acpRegistryIconUrl}
                      className="size-4 rounded-full bg-(--chat-composer-glass-surface,var(--background)) ring-2 ring-(--chat-composer-glass-surface,var(--background))"
                      iconClassName="size-4"
                    />
                  ) : null,
                )}
              {selectedEntries.length > 3 ? (
                <span className="relative z-30 flex size-4 items-center justify-center rounded-full bg-(--chat-composer-glass-surface,var(--background)) text-3xs ring-2 ring-(--chat-composer-glass-surface,var(--background))">
                  +{selectedEntries.length - 3}
                </span>
              ) : null}
            </span>
          ) : activeEntry && props.triggerLabel === undefined ? (
            <ProviderInstanceIcon
              driverKind={activeEntry.driverKind}
              displayName={activeEntry.displayName}
              accentColor={activeEntry.accentColor}
              acpRegistryAgentId={activeEntry.acpRegistryAgentId}
              acpRegistryIconUrl={activeEntry.acpRegistryIconUrl}
              showBadge={showInstanceBadge}
              badgeText={instanceBadgeText}
              className="h-4"
              size="compact"
              // The control's -mx-0.5 on SVGs would let the tab cover more of the logo.
              iconClassName={cn("size-4 mx-0!", props.activeProviderIconClassName)}
              indicatorBackground={props.instanceIndicatorBackground ?? "var(--contrast-input)"}
            />
          ) : null}
          <span
            className={cn(
              "min-w-0 flex-1 overflow-hidden truncate",
              // A long model name would otherwise push the other composer controls out.
              props.isComposerOwned && "max-w-56",
            )}
            data-chat-provider-model-picker-label="true"
          >
            {props.triggerLabel ?? multipleLabel ?? triggerTitle}
          </span>
          {selectedModel?.isUnavailable &&
          !props.isComposerOwned &&
          !selectedEntries &&
          props.triggerLabel === undefined ? (
            <Badge variant="outline" size="sm">
              <T context="badge on a model that cannot be selected">Unavailable</T>
            </Badge>
          ) : null}
        </span>
        <span aria-hidden="true" className="flex items-center">
          <ComposerControlChevron size={size} />
        </span>
      </SharedTooltipTrigger>
      <PopoverPopup
        {...(props.isComposerOwned ? composerFloatingLayerProps : {})}
        aria-label={gt`Choose model`}
        ref={(popup) => {
          popupRef.current = popup;
          const unlock = preparing ? undefined : lockBackgroundScroll(popup);
          return () => {
            popupRef.current = null;
            unlock?.();
          };
        }}
        initialFocus={isCoarsePointer ? popupRef : docked ? focusSearchOnOpen : searchInputRef}
        align={props.popupAlign ?? "start"}
        // Docked, the popup opens above the composer and slides over it when that space is short,
        // so a short window gets its full height (Floating UI sizes to the viewport) instead of a sliver.
        {...(docked
          ? { side: "top" as const, collisionAvoidance: { side: "shift", align: "shift" } as const }
          : {})}
        className={cn(
          "before:hidden",
          // Keep Floating UI's placement updates from restyling every model and effort row.
          docked && "[--anchor-height:initial] [--anchor-width:initial]",
        )}
        padding="none"
        keepMounted={docked && (preparing || isMenuOpen)}
        layoutWhileClosed={docked}
        touchBackdrop
      >
        {props.effortColumn ? (
          <>
            {isMenuOpen && <OpenPopupRegistration />}
            <DockedPickerContext value={{ modelLabel: triggerTitle }}>
              <div className="flex max-h-(--available-height) max-w-(--available-width) flex-col [--transform-origin:initial]">
                {/* One fixed height, so a model with more options never resizes the popup. Short
                  windows shrink it and keep the footer. */}
                <div className="flex h-86.5 min-h-0 [--available-height:initial] [--available-width:initial] max-sm:h-auto max-sm:flex-col">
                  {picker}
                  <div
                    data-model-picker-effort
                    className="flex min-h-0 w-48 flex-col sm:shrink-0 border-l border-border/70 bg-muted/40 max-sm:h-64 max-sm:w-full max-sm:border-t max-sm:border-l-0"
                    onKeyDown={(event) => {
                      if (
                        event.key !== "ArrowLeft" ||
                        event.altKey ||
                        event.ctrlKey ||
                        event.metaKey
                      )
                        return;
                      event.preventDefault();
                      event.stopPropagation();
                      searchInputRef.current?.focus();
                    }}
                  >
                    {props.effortColumn}
                  </div>
                </div>
                {props.footer}
              </div>
            </DockedPickerContext>
          </>
        ) : (
          picker
        )}
        {props.selectedModels === undefined && !docked ? (
          <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
});
