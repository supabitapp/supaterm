import {
  buildTraitsTriggerLabel,
  getDescriptorStringValue,
  getTraitSelectChange,
  replaceDescriptorCurrentValue,
  selectableProviderOptionChoices,
  isReasoningSelect,
} from "@supaterm/client-runtime/model-traits";
import {
  type ModelSelection,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ScopedThreadRef,
  type ServerProviderModel,
} from "@supaterm/contracts";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentLabel,
  getProviderOptionDescriptors,
  isClaudeUltrathinkPrompt,
  resolveSelectableModel,
} from "@supaterm/shared/model";
import {
  getSpeedToggle,
  getSpeedToggleChoices,
  getSpeedToggleNextValue,
  SPEED_TOGGLE_LABELS,
  type SpeedToggle,
  type SpeedToggleChoice,
  type SpeedToggleLevel,
} from "@supaterm/client-runtime/provider-speed-toggle";
import { memo } from "react";
import { BrainIcon, ZapIcon, ZapFilledIcon } from "@supaterm/icons";
import { UltrafastIcon } from "../Icons";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator as MenuDivider,
  MenuShortcut,
  MenuTrigger,
} from "../ui/menu";
import { useComposerDraftStore, DraftId } from "../../composerDraftStore";
import { getProviderModelCapabilities, keepsUnavailableModelOptions } from "../../providerModels";
import { cn, isMacPlatform } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { TooltipShortcutLabel } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  ComposerControl,
  ComposerControlChevron,
  ComposerControlIcon,
  type ComposerControlSize,
} from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import { useComposerMenuState } from "./useComposerMenuState";
import { msg, T, useGT, useMessages, type Msg, type M, mSource } from "gt-react";
import { type MessageResolver } from "~/i18n/messages";

type ProviderOptions = ReadonlyArray<ProviderOptionSelection>;

/**
 * All the picker reads from the prompt while rendering. Passing this instead of
 * the prompt keeps the picker from re-rendering on every keystroke.
 */
export type PromptUltrathink = "none" | "prefix" | "body";

export function readPromptUltrathink(prompt: string): PromptUltrathink {
  if (!isClaudeUltrathinkPrompt(prompt)) return "none";
  return isClaudeUltrathinkPrompt(prompt.replace(/^Ultrathink:\s*/i, "")) ? "body" : "prefix";
}

const SAVED_OPTION_LABELS: Readonly<Record<string, string | Msg>> = {
  agent: msg({ context: "model option name" })`Agent`,
  effort: msg({ context: "model option name" })`Effort`,
  reasoningEffort: msg("Reasoning effort"),
  variant: msg({ context: "model option name" })`Reasoning`,
};

function savedOptionLabel(id: string, resolve: MessageResolver): string {
  const saved = SAVED_OPTION_LABELS[id];
  return saved !== undefined
    ? resolve(saved)
    : id
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/^./, (character) => character.toUpperCase());
}

function buildUnavailableModelOptionDescriptors(
  selections: ProviderOptions | null | undefined,
  resolve: MessageResolver,
): ReadonlyArray<ProviderOptionDescriptor> {
  return (selections ?? []).map((selection) =>
    typeof selection.value === "boolean"
      ? {
          id: selection.id,
          label: savedOptionLabel(selection.id, resolve),
          type: "boolean" as const,
          currentValue: selection.value,
        }
      : {
          id: selection.id,
          label: savedOptionLabel(selection.id, resolve),
          type: "select" as const,
          options: [{ id: selection.value, label: selection.value }],
          currentValue: selection.value,
        },
  );
}

type TraitsPersistence =
  | {
      threadRef?: ScopedThreadRef;
      draftId?: DraftId;
      /** Runs after a change is written to the draft. */
      onDraftModelOptionsChange?: () => void;
      onModelOptionsChange?: never;
    }
  | {
      threadRef?: undefined;
      onDraftModelOptionsChange?: never;
      onModelOptionsChange: (nextOptions: ProviderOptions | undefined) => void;
    };

function DefaultBadge() {
  return (
    <Badge variant="outline" size="sm" className="min-w-0">
      <T context="the default option in a list">Default</T>
    </Badge>
  );
}

function getSelectedTraits(
  provider: ProviderDriverKind,
  models: ReadonlyArray<ServerProviderModel>,
  model: string | null | undefined,
  promptUltrathink: PromptUltrathink,
  modelOptions: ProviderOptions | null | undefined,
  allowPromptInjectedEffort: boolean,
  resolve: MessageResolver = mSource,
) {
  const caps = getProviderModelCapabilities(models, model, provider);
  const modelIsUnavailable =
    keepsUnavailableModelOptions(provider, model) &&
    resolveSelectableModel(provider, model, models) === null;
  const descriptors = modelIsUnavailable
    ? buildUnavailableModelOptionDescriptors(
        modelOptions?.filter((option) => option.id !== "agent" || option.value !== "plan"),
        resolve,
      )
    : getProviderOptionDescriptors({
        caps,
        selections: modelOptions,
      });
  const selectDescriptors = descriptors.filter(
    (descriptor): descriptor is Extract<ProviderOptionDescriptor, { type: "select" }> =>
      descriptor.type === "select",
  );
  const booleanDescriptors = descriptors.filter(
    (descriptor): descriptor is Extract<ProviderOptionDescriptor, { type: "boolean" }> =>
      descriptor.type === "boolean",
  );
  const primarySelectDescriptor = selectDescriptors[0] ?? null;
  const contextWindowDescriptor =
    selectDescriptors.find((descriptor) => descriptor.id === "contextWindow") ?? null;
  const agentDescriptor = selectDescriptors.find((descriptor) => descriptor.id === "agent") ?? null;
  const thinkingDescriptor =
    booleanDescriptors.find((descriptor) => descriptor.id === "thinking") ?? null;

  const ultrathinkPromptControlled =
    allowPromptInjectedEffort &&
    (primarySelectDescriptor?.promptInjectedValues?.length ?? 0) > 0 &&
    promptUltrathink !== "none";

  const ultrathinkInBodyText = ultrathinkPromptControlled && promptUltrathink === "body";
  const effort =
    (ultrathinkPromptControlled
      ? "ultrathink"
      : getDescriptorStringValue(primarySelectDescriptor)) ?? null;
  const thinkingEnabled =
    typeof thinkingDescriptor?.currentValue === "boolean" ? thinkingDescriptor.currentValue : null;
  const contextWindow = getDescriptorStringValue(contextWindowDescriptor);
  const selectedAgent = getDescriptorStringValue(agentDescriptor);
  const selectedAgentLabel = agentDescriptor
    ? getProviderOptionCurrentLabel(agentDescriptor)
    : null;

  return {
    caps,
    descriptors,
    selectDescriptors,
    booleanDescriptors,
    primarySelectDescriptor,
    contextWindowDescriptor,
    agentDescriptor,
    thinkingDescriptor,
    effort,
    thinkingEnabled,
    contextWindow,
    ultrathinkPromptControlled,
    ultrathinkInBodyText,
    selectedAgent,
    selectedAgentLabel,
    modelIsUnavailable,
  };
}

function getTraitsSectionVisibility(input: {
  provider: ProviderDriverKind;
  models: ReadonlyArray<ServerProviderModel>;
  model: string | null | undefined;
  promptUltrathink?: PromptUltrathink | undefined;
  modelOptions: ProviderOptions | null | undefined;
  allowPromptInjectedEffort?: boolean;
  resolve?: MessageResolver;
}) {
  const selected = getSelectedTraits(
    input.provider,
    input.models,
    input.model,
    input.promptUltrathink ?? "none",
    input.modelOptions,
    input.allowPromptInjectedEffort ?? true,
    input.resolve,
  );

  const speedToggle = selected.modelIsUnavailable ? null : getSpeedToggle(selected.descriptors);
  const toggleOnlyDescriptorId = speedToggle?.coversDescriptor ? speedToggle.descriptorId : null;
  const hasMenuControls =
    selected.descriptors.some(
      (descriptor) =>
        descriptor.id !== toggleOnlyDescriptorId &&
        (descriptor.type === "select" || descriptor.type === "boolean"),
    ) ||
    (selected.modelIsUnavailable && selected.descriptors.length > 0);

  return {
    ...selected,
    speedToggle,
    toggleOnlyDescriptorId,
    hasMenuControls,
    hasAnyControls: hasMenuControls || speedToggle !== null,
  };
}

/**
 * `modelOptions` must already carry the composer's implicit defaults (see
 * `withImplicitFastModeDefault`) so the persisted selection matches what the
 * picker would write.
 */
export function getReasoningTraitStep(
  input: {
    provider: ProviderDriverKind;
    instanceId: ProviderInstanceId;
    model: string;
    models: ReadonlyArray<ServerProviderModel>;
    modelOptions: ProviderOptions | undefined;
    reportedModelSelection: ModelSelection | null | undefined;
    prompt: string;
    direction: 1 | -1;
  },
  m: M,
) {
  const selected = getSelectedTraits(
    input.provider,
    input.models,
    input.model,
    readPromptUltrathink(input.prompt),
    input.modelOptions,
    true,
    m,
  );
  if (selected.modelIsUnavailable || selected.ultrathinkInBodyText) return null;
  const descriptor = selected.selectDescriptors.find(isReasoningSelect);
  const choices = descriptor ? selectableProviderOptionChoices(descriptor) : [];
  if (!descriptor || choices.length < 2) return null;
  const isPrimary = descriptor.id === selected.primarySelectDescriptor?.id;
  const current =
    isPrimary && selected.ultrathinkPromptControlled
      ? "ultrathink"
      : getDescriptorStringValue(
          descriptor,
          { instanceId: input.instanceId, model: input.model, options: input.modelOptions ?? [] },
          input.reportedModelSelection,
        );
  // Walk the full catalog order so a typed Ultrathink keeps its place, then land on a pickable level.
  const ordered = input.direction > 0 ? descriptor.options : descriptor.options.toReversed();
  const position =
    [current, getDescriptorStringValue(descriptor)]
      .map((value) => ordered.findIndex((option) => option.id === value))
      .find((index) => index >= 0) ?? -1;
  const next = [...ordered.slice(position + 1), ...ordered.slice(0, Math.max(position, 0))].find(
    (option) => choices.includes(option),
  );
  const change = next && getTraitSelectChange(selected, descriptor, input.prompt, next.id);
  return change?.modelOptions ? { prompt: change.prompt, modelOptions: change.modelOptions } : null;
}

/** What the Fast mode toggle would write, or null when the model has no speed option. */
export function getSpeedToggleChange(input: {
  provider: ProviderDriverKind;
  models: ReadonlyArray<ServerProviderModel>;
  model: string | null | undefined;
  prompt: string;
  modelOptions: ProviderOptions | null | undefined;
}): { modelOptions: ProviderOptions | undefined; level: SpeedToggleLevel } | null {
  const { descriptors, speedToggle } = getTraitsSectionVisibility({
    ...input,
    promptUltrathink: readPromptUltrathink(input.prompt),
  });
  if (speedToggle === null) return null;
  const nextValue = getSpeedToggleNextValue(speedToggle);
  return {
    modelOptions: buildProviderOptionSelectionsFromDescriptors(
      replaceDescriptorCurrentValue(descriptors, speedToggle.descriptorId, nextValue),
    ),
    level: speedToggleLevelForValue(speedToggle, nextValue),
  };
}

function speedToggleLevelForValue(
  speedToggle: SpeedToggle,
  value: string | boolean,
): SpeedToggleLevel {
  if (value === speedToggle.offValue) return "off";
  if (value === speedToggle.ultrafastValue) return "ultrafast";
  return "fast";
}

export function shouldRenderTraitsControls(input: {
  provider: ProviderDriverKind;
  models: ReadonlyArray<ServerProviderModel>;
  model: string | null | undefined;
  promptUltrathink?: PromptUltrathink | undefined;
  modelOptions: ProviderOptions | null | undefined;
  allowPromptInjectedEffort?: boolean;
}): boolean {
  return getTraitsSectionVisibility(input).hasAnyControls;
}

interface TraitsMenuContentProps {
  provider: ProviderDriverKind;
  instanceId?: ProviderInstanceId;
  models: ReadonlyArray<ServerProviderModel>;
  model: string | null | undefined;
  promptUltrathink?: PromptUltrathink | undefined;
  /** Receives an edit of the live prompt; the picker never holds the prompt text itself. */
  onPromptEdit?: (edit: (prompt: string) => string) => void;
  modelOptions?: ProviderOptions | null | undefined;
  reportedModelSelection?: ModelSelection | null | undefined;
  allowPromptInjectedEffort?: boolean;
  triggerClassName?: string;
  isComposerOwned?: boolean;
}

function useUpdateModelOptions(
  provider: ProviderDriverKind,
  instanceId: ProviderInstanceId | undefined,
  model: string | null | undefined,
  persistence: TraitsPersistence,
) {
  const setProviderModelOptions = useComposerDraftStore((store) => store.setProviderModelOptions);
  return (nextOptions: ProviderOptions | undefined) => {
    if ("onModelOptionsChange" in persistence) {
      persistence.onModelOptionsChange(nextOptions);
      return;
    }
    const threadTarget = persistence.threadRef ?? persistence.draftId;
    if (!threadTarget) {
      return;
    }
    setProviderModelOptions(threadTarget, provider, nextOptions, {
      ...(instanceId ? { instanceId } : {}),
      model,
      persistSticky: true,
    });
    persistence.onDraftModelOptionsChange?.();
  };
}

export const TraitsMenuContent = memo(function TraitsMenuContentImpl({
  provider,
  instanceId,
  models,
  model,
  promptUltrathink,
  onPromptEdit,
  modelOptions,
  reportedModelSelection,
  allowPromptInjectedEffort = true,
  omitToggleOnlyOptions = false,
  ...persistence
}: TraitsMenuContentProps & TraitsPersistence & { omitToggleOnlyOptions?: boolean }) {
  const gt = useGT();
  const resolve = useMessages();
  const modelSelection =
    instanceId && model ? { instanceId, model, options: modelOptions ?? [] } : null;
  const updateModelOptions = useUpdateModelOptions(provider, instanceId, model, persistence);
  const selected = getTraitsSectionVisibility({
    provider,
    models,
    model,
    promptUltrathink,
    modelOptions,
    allowPromptInjectedEffort,
    resolve,
  });
  const {
    descriptors,
    selectDescriptors,
    booleanDescriptors,
    primarySelectDescriptor,
    ultrathinkPromptControlled,
    ultrathinkInBodyText,
    toggleOnlyDescriptorId,
    hasAnyControls,
    modelIsUnavailable,
  } = selected;
  const omittedDescriptorId = omitToggleOnlyOptions ? toggleOnlyDescriptorId : null;
  const menuSelectDescriptors = selectDescriptors.filter(
    (descriptor) => descriptor.id !== omittedDescriptorId,
  );
  const menuBooleanDescriptors = booleanDescriptors.filter(
    (descriptor) => descriptor.id !== omittedDescriptorId,
  );
  const updateDescriptors = (nextDescriptors: ReadonlyArray<ProviderOptionDescriptor>) => {
    updateModelOptions(buildProviderOptionSelectionsFromDescriptors(nextDescriptors));
  };

  const handleSelectChange = (
    descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>,
    value: string,
  ) => {
    // Whether a pick applies, and the options it writes, do not depend on the prompt text.
    const change = getTraitSelectChange(selected, descriptor, "", value);
    if (!change) return;
    onPromptEdit?.(
      (prompt) => getTraitSelectChange(selected, descriptor, prompt, value)?.prompt ?? prompt,
    );
    updateModelOptions(change.modelOptions);
  };

  if (!hasAnyControls) {
    return null;
  }

  if (modelIsUnavailable) {
    return (
      <>
        {descriptors.map((descriptor, index) => {
          const value = getProviderOptionCurrentLabel(
            descriptor,
            modelSelection,
            reportedModelSelection,
          );
          if (!value) return null;
          return (
            <div key={descriptor.id}>
              {index > 0 ? <MenuDivider /> : null}
              <MenuGroup>
                <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
                  {descriptor.label}
                </div>
                <div className="px-2 pb-1.5 text-muted-foreground/80 text-xs">{value}</div>
              </MenuGroup>
            </div>
          );
        })}
      </>
    );
  }

  return (
    <>
      {menuSelectDescriptors.map((descriptor, index) => {
        const selectedValue =
          ultrathinkPromptControlled && descriptor.id === primarySelectDescriptor?.id
            ? "ultrathink"
            : (getDescriptorStringValue(descriptor, modelSelection, reportedModelSelection) ?? "");

        return (
          <div key={descriptor.id}>
            {index > 0 ? <MenuDivider /> : null}
            <MenuGroup>
              <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
                {descriptor.label}
              </div>
              {ultrathinkInBodyText && descriptor.id === primarySelectDescriptor?.id ? (
                <div className="px-2 pb-1.5 text-muted-foreground/80 text-xs">
                  {gt`Your prompt contains "ultrathink" in the text. Remove it to change this option.`}
                </div>
              ) : null}
              <MenuRadioGroup
                value={selectedValue}
                onValueChange={(value) => handleSelectChange(descriptor, value)}
              >
                {selectableProviderOptionChoices(descriptor).map((option) => (
                  <MenuRadioItem
                    key={option.id}
                    value={option.id}
                    hideIndicator
                    closeOnClick
                    disabled={ultrathinkInBodyText && descriptor.id === primarySelectDescriptor?.id}
                  >
                    <span className="flex w-full min-w-0 flex-col">
                      <span className="flex min-w-0 items-center gap-1">
                        <span className="min-w-0 truncate">{option.label}</span>
                        {option.isDefault ? <DefaultBadge /> : null}
                      </span>
                      {option.description ? (
                        <span className="max-w-56 text-pretty text-muted-foreground/80 text-xs">
                          {option.description}
                        </span>
                      ) : null}
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
          </div>
        );
      })}
      {menuBooleanDescriptors.map((descriptor, index) => {
        const selectedValue = descriptor.currentValue === true ? "on" : "off";

        return (
          <div key={descriptor.id}>
            {index > 0 || menuSelectDescriptors.length > 0 ? <MenuDivider /> : null}
            <MenuGroup>
              <div className="px-2 py-1.5 font-medium text-muted-foreground text-xs">
                {descriptor.label}
              </div>
              <MenuRadioGroup
                value={selectedValue}
                onValueChange={(value) => {
                  updateDescriptors(
                    replaceDescriptorCurrentValue(descriptors, descriptor.id, value === "on"),
                  );
                }}
              >
                {(["on", "off"] as const).map((value) => (
                  <MenuRadioItem key={value} value={value} hideIndicator closeOnClick>
                    <span className="flex w-full min-w-0 items-center justify-between gap-3">
                      <span>
                        {value === "on"
                          ? gt({ context: "option state" })`On`
                          : gt({ context: "option state" })`Off`}
                      </span>
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
          </div>
        );
      })}
    </>
  );
});

function SpeedToggleControl({
  speedToggle,
  descriptors,
  size,
  disabled,
  hidden,
  isComposerOwned,
  shortcutLabel,
  onSelect,
}: {
  speedToggle: SpeedToggle;
  descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  size: ComposerControlSize;
  disabled: boolean;
  hidden: boolean;
  isComposerOwned: boolean | undefined;
  shortcutLabel: string | null;
  onSelect: (value: string | boolean) => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const composerFloatingLayerProps = useComposerMenuProps();
  const choices = getSpeedToggleChoices(speedToggle, descriptors);
  const ultrafastChoice = choices?.find(({ level }) => level === "ultrafast");
  const toggleChoice = (choice: SpeedToggleChoice) =>
    onSelect(speedToggle.level === choice.level ? speedToggle.offValue : choice.value);
  const [isMenuOpen, setIsMenuOpen] = useComposerMenuState(hidden || disabled || !choices);
  const speedOn = speedToggle.level !== "off";
  const speedIcon = speedOn ? ZapFilledIcon : ZapIcon;
  const button = (
    <ComposerControl
      size={size}
      iconOnly
      activeBackground={false}
      className={
        speedOn
          ? "forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
          : undefined
      }
      disabled={disabled}
      {...(choices
        ? { "aria-label": messages(SPEED_TOGGLE_LABELS[speedToggle.level]) }
        : {
            "aria-label": gt`Fast mode`,
            "aria-pressed": speedOn,
            onClick: () => onSelect(getSpeedToggleNextValue(speedToggle)),
          })}
    />
  );
  const levelLabel = (
    <TooltipShortcutLabel shortcut={shortcutLabel}>
      {messages(SPEED_TOGGLE_LABELS[speedToggle.level])}
    </TooltipShortcutLabel>
  );
  const trigger = (
    <SharedTooltipTrigger
      render={
        choices ? (
          <MenuTrigger
            render={button}
            onMouseDown={(event) => {
              if (event.altKey) event.preventBaseUIHandler();
            }}
            onClick={(event) => {
              if (!event.altKey || !ultrafastChoice) return;
              event.preventBaseUIHandler();
              toggleChoice(ultrafastChoice);
            }}
          />
        ) : (
          button
        )
      }
      label={
        choices ? (
          <span className="grid gap-1.5 py-0.5">
            {levelLabel}
            <TooltipShortcutLabel
              shortcut={isMacPlatform(navigator.platform) ? "⌥ Click" : "Alt+Click"}
            >
              {gt`Toggle Ultrafast`}
            </TooltipShortcutLabel>
          </span>
        ) : (
          levelLabel
        )
      }
      side="top"
    >
      <ComposerControlIcon
        icon={speedToggle.level === "ultrafast" ? UltrafastIcon : speedIcon}
        size={size}
        className={speedOn ? "text-fast-mode" : undefined}
      />
    </SharedTooltipTrigger>
  );
  if (!choices) return trigger;

  return (
    <Menu open={isMenuOpen} onOpenChange={(open) => setIsMenuOpen(open && !disabled)}>
      {trigger}
      <MenuPopup align="end" {...(isComposerOwned ? composerFloatingLayerProps : {})}>
        {choices.map((choice) => (
          <MenuCheckboxItem
            key={choice.level}
            variant="plain"
            checked={speedToggle.level === choice.level}
            closeOnClick
            onCheckedChange={() => toggleChoice(choice)}
          >
            <span className="flex w-full min-w-0 items-start gap-2">
              <ComposerControlIcon
                icon={choice.level === "ultrafast" ? UltrafastIcon : ZapFilledIcon}
                size="sm"
                className={cn(
                  "mt-0.5",
                  speedToggle.level === choice.level ? "text-fast-mode" : "text-muted-foreground",
                )}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span>
                  {choice.level === "fast"
                    ? gt({ context: "model speed" })`Fast`
                    : gt({ context: "model speed" })`Ultrafast`}
                </span>
                {choice.description ? (
                  <span className="max-w-56 text-pretty text-muted-foreground/80 text-xs">
                    {choice.description}
                  </span>
                ) : null}
              </span>
              {choice.level === "fast" && shortcutLabel ? (
                <MenuShortcut>{shortcutLabel}</MenuShortcut>
              ) : null}
            </span>
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

export const TraitsPicker = memo(function TraitsPicker({
  provider,
  instanceId,
  models,
  model,
  promptUltrathink,
  onPromptEdit,
  modelOptions,
  reportedModelSelection,
  allowPromptInjectedEffort = true,
  triggerClassName,
  isComposerOwned,
  shortcutLabel = null,
  speedShortcutLabel = null,
  size = "sm",
  hidden = false,
  disabled = false,
  ...persistence
}: TraitsMenuContentProps &
  TraitsPersistence & {
    size?: ComposerControlSize;
    hidden?: boolean;
    /** The key that opens the picker, shown on its trigger. */
    shortcutLabel?: string | null;
    speedShortcutLabel?: string | null;
    disabled?: boolean;
  }) {
  const messages = useMessages();
  const composerFloatingLayerProps = useComposerMenuProps();
  const [isMenuOpen, setIsMenuOpen] = useComposerMenuState(hidden || disabled);
  const updateModelOptions = useUpdateModelOptions(provider, instanceId, model, persistence);
  const resolve = useMessages();
  const {
    descriptors,
    primarySelectDescriptor,
    speedToggle,
    ultrathinkPromptControlled,
    hasMenuControls,
    hasAnyControls,
  } = getTraitsSectionVisibility({
    provider,
    models,
    model,
    promptUltrathink,
    modelOptions,
    allowPromptInjectedEffort,
    resolve,
  });
  if (!hasAnyControls) {
    return null;
  }

  const speedToggleControl = speedToggle ? (
    <SpeedToggleControl
      speedToggle={speedToggle}
      descriptors={descriptors}
      size={size}
      disabled={disabled}
      hidden={hidden}
      isComposerOwned={isComposerOwned}
      shortcutLabel={speedShortcutLabel}
      onSelect={(value) =>
        updateModelOptions(
          buildProviderOptionSelectionsFromDescriptors(
            replaceDescriptorCurrentValue(descriptors, speedToggle.descriptorId, value),
          ),
        )
      }
    />
  ) : null;

  if (!hasMenuControls) {
    return speedToggleControl;
  }

  const triggerLabel = buildTraitsTriggerLabel({
    descriptors,
    speedToggle,
    primarySelectDescriptorId: primarySelectDescriptor?.id ?? null,
    ultrathinkPromptControlled,
    modelSelection: instanceId && model ? { instanceId, model, options: modelOptions ?? [] } : null,
    reportedModelSelection,
    resolve: messages,
  });

  const isCodexStyle = provider === "codex";

  return (
    <>
      <Menu
        open={isMenuOpen}
        onOpenChange={(open) => {
          setIsMenuOpen(open && !disabled);
        }}
      >
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <ComposerControl
                  disabled={disabled}
                  aria-label={triggerLabel}
                  data-composer-shortcut={isComposerOwned ? "composer.effort" : undefined}
                  size={size}
                  className={cn(
                    isCodexStyle
                      ? "min-w-0 max-w-40 shrink justify-start overflow-hidden whitespace-nowrap sm:max-w-48"
                      : "shrink-0 whitespace-nowrap",
                    triggerClassName,
                  )}
                />
              }
            />
          }
          label={
            <TooltipShortcutLabel shortcut={shortcutLabel}>{triggerLabel}</TooltipShortcutLabel>
          }
          side="top"
        >
          {isCodexStyle ? (
            <span
              className={cn(
                "flex min-w-0 w-full items-center",
                size === "xs" ? "gap-1" : "gap-1.5",
              )}
            >
              <span
                data-composer-control-compact-icon
                className="pointer-events-none invisible absolute"
              >
                <ComposerControlIcon icon={BrainIcon} size={size} />
              </span>
              <span data-composer-control-label className="min-w-0 truncate">
                {triggerLabel}
              </span>
              <ComposerControlChevron size={size} />
            </span>
          ) : (
            <>
              <span
                data-composer-control-compact-icon
                className="pointer-events-none invisible absolute"
              >
                <ComposerControlIcon icon={BrainIcon} size={size} />
              </span>
              <span data-composer-control-label>{triggerLabel}</span>
              <ComposerControlChevron size={size} />
            </>
          )}
        </SharedTooltipTrigger>
        <MenuPopup align="start" {...(isComposerOwned ? composerFloatingLayerProps : {})}>
          <TraitsMenuContent
            provider={provider}
            {...(instanceId ? { instanceId } : {})}
            models={models}
            model={model}
            promptUltrathink={promptUltrathink}
            {...(onPromptEdit ? { onPromptEdit } : {})}
            modelOptions={modelOptions}
            reportedModelSelection={reportedModelSelection}
            allowPromptInjectedEffort={allowPromptInjectedEffort}
            omitToggleOnlyOptions
            {...persistence}
          />
        </MenuPopup>
      </Menu>
      {speedToggleControl}
    </>
  );
});
