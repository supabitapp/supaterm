import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import type { ModelOption } from "../../lib/modelOptions";
import { useGT } from "gt-react-native";

export type ModelRowProps = {
  readonly option: ModelOption;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly isFavorite: boolean;
  readonly favoritesLoaded: boolean;
  readonly onToggleFavorite: () => void;
  readonly onToggleHidden?: () => void;
  readonly hiddenUpdatePending?: boolean;
  readonly showProvider?: boolean;
  readonly isFirst: boolean;
  readonly isLast: boolean;
};

export type ChoiceRowProps = {
  readonly isDefault?: boolean;
  readonly label: string;
  readonly description?: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly isLast: boolean;
};

type RowSelectionProps = {
  readonly leadingSelection?: ReactNode;
  readonly trailingSelection?: ReactNode;
  readonly minimumHeight?: number;
};

export function ModelRowContent(
  props: ModelRowProps &
    RowSelectionProps & {
      readonly labelNumberOfLines: number;
    },
) {
  const gt = useGT();
  const badge = props.option.providerBadge;
  const disabled =
    props.option.isUnavailable === true || (props.option.isHidden === true && !props.selected);
  const providerNameLabel = props.showProvider && badge?.showBadge ? badge.displayName : null;
  const subtitle = [providerNameLabel, props.option.subtitle].filter(Boolean).join(" · ");
  return (
    <View
      style={props.minimumHeight === undefined ? undefined : { minHeight: props.minimumHeight }}
      className={cn(
        "mx-4 min-h-[48px] flex-row items-center bg-grouped-card pl-4 pr-1 android:pr-0.5",
        props.isFirst && "rounded-t-2xl pt-1",
        props.isLast ? "rounded-b-2xl pb-1" : "border-b border-border-subtle",
      )}
    >
      <Pressable
        accessibilityLabel={[
          props.option.label,
          props.showProvider ? props.option.providerLabel : null,
          props.option.subtitle,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityRole="radio"
        accessibilityState={{
          checked: props.selected,
          disabled,
        }}
        className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-70"
        disabled={disabled}
        onPress={props.onPress}
      >
        {props.leadingSelection}
        {props.showProvider ? (
          <View className="w-5 shrink-0 items-center justify-center">
            {badge?.showBadge ? (
              <ProviderInstanceIcon
                iconUrl={props.option.providerIconUrl}
                provider={props.option.providerDriver}
                displayName={badge.displayName}
                accentColor={badge.accentColor}
                showBadge
                surfaceClassName="border-grouped-card"
                size={16}
              />
            ) : (
              <ProviderIcon
                iconUrl={props.option.providerIconUrl}
                provider={props.option.providerDriver}
                size={16}
              />
            )}
          </View>
        ) : null}
        <View className="min-w-0 flex-1 py-1.5">
          <View className="flex-row items-center gap-2">
            <Text
              className="min-w-0 shrink text-base font-supaterm-medium text-foreground"
              numberOfLines={props.labelNumberOfLines}
            >
              {props.option.label}
            </Text>
            {props.option.isDefault && !props.showProvider ? (
              <View className="rounded-md bg-subtle-strong px-1.5 py-0.5">
                <Text className="text-3xs font-supaterm-bold text-foreground-muted">
                  {gt({ context: "badge on the default model" })`Default`}
                </Text>
              </View>
            ) : null}
            {props.option.isLegacy ? (
              <View className="rounded-md bg-subtle px-1.5 py-0.5">
                <Text className="text-3xs font-supaterm-bold text-foreground-muted">
                  {gt({ context: "badge on an older model" })`Legacy`}
                </Text>
              </View>
            ) : null}
            {props.option.isHidden ? (
              <Text className="text-xs text-foreground-muted">
                {gt({ context: "model is hidden from the picker" })`Hidden`}
              </Text>
            ) : null}
            {props.option.isUnavailable ? (
              <Text className="text-xs text-foreground">
                {gt({ context: "model cannot be used" })`Unavailable`}
              </Text>
            ) : null}
          </View>
          {subtitle ? (
            <Text
              className="text-xs text-foreground-muted"
              numberOfLines={props.labelNumberOfLines}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
        {props.trailingSelection}
      </Pressable>
      {props.onToggleHidden ? (
        <Pressable
          accessibilityLabel={
            props.option.isHidden
              ? gt`Show model: ${{ provider: props.option.providerLabel }}, ${{ model: props.option.label }}`
              : gt`Hide model: ${{ provider: props.option.providerLabel }}, ${{ model: props.option.label }}`
          }
          accessibilityRole="button"
          accessibilityState={{ disabled: props.hiddenUpdatePending === true }}
          className="min-h-[48px] min-w-[48px] items-center justify-center"
          disabled={props.hiddenUpdatePending}
          onPress={props.onToggleHidden}
        >
          <SymbolView
            name={props.option.isHidden ? "eye.slash" : "eye"}
            size={18}
            tintColorClassName={props.option.isHidden ? "accent-icon-subtle" : "accent-icon"}
            type="monochrome"
          />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityLabel={
          props.isFavorite
            ? gt`Remove from favorites: ${{ provider: props.option.providerLabel }}, ${{ model: props.option.label }}`
            : gt`Add to favorites: ${{ provider: props.option.providerLabel }}, ${{ model: props.option.label }}`
        }
        accessibilityRole="button"
        accessibilityState={{ disabled: !props.favoritesLoaded, selected: props.isFavorite }}
        className="min-h-[48px] min-w-[48px] items-center justify-center"
        disabled={!props.favoritesLoaded}
        onPress={props.onToggleFavorite}
      >
        <SymbolView
          name={props.isFavorite ? "star.fill" : "star"}
          size={18}
          tintColorClassName={props.isFavorite ? "accent-icon" : "accent-icon-subtle"}
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}

export function ChoiceRowContent(props: ChoiceRowProps & RowSelectionProps) {
  const gt = useGT();
  const defaultText = gt`Default`;
  const defaultLabel = props.isDefault && props.label !== defaultText ? defaultText : null;
  return (
    <Pressable
      accessibilityLabel={[props.label, defaultLabel, props.description].filter(Boolean).join(", ")}
      accessibilityRole="radio"
      accessibilityState={{ checked: props.selected, disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={props.minimumHeight === undefined ? undefined : { minHeight: props.minimumHeight }}
      className={cn(
        "min-h-[44px] flex-row items-center gap-3 bg-grouped-card px-4 py-2 active:bg-subtle",
        !props.isLast && "border-b border-border-subtle",
      )}
    >
      {props.leadingSelection}
      <View className={cn("min-w-0 flex-1 gap-0.5", props.disabled && "opacity-50")}>
        <Text className="text-base font-supaterm-medium text-foreground">{props.label}</Text>
        {props.description ? (
          <Text className="text-sm leading-5 text-foreground-muted">{props.description}</Text>
        ) : null}
      </View>
      {defaultLabel ? <Text className="text-sm text-foreground-muted">{defaultLabel}</Text> : null}
      {props.trailingSelection}
    </Pressable>
  );
}
