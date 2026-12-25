import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { LIST_SECTION_RADIUS, ListRowSeparator } from "../../components/ui/ListSection";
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
};

type RowSelectionProps = {
  readonly leadingSelection?: ReactNode;
  readonly trailingSelection?: ReactNode;
  readonly minimumHeight?: number;
};

export function ModelRowContent(
  props: ModelRowProps &
    RowSelectionProps & {
      readonly subtitleNumberOfLines: number;
    },
) {
  const gt = useGT();
  const badge = props.option.providerBadge;
  const disabled =
    props.option.isUnavailable === true || (props.option.isHidden === true && !props.selected);
  const providerNameLabel = props.showProvider && badge?.showBadge ? badge.displayName : null;
  const subtitle = [providerNameLabel, props.option.subtitle].filter(Boolean).join(" · ");
  const topRadius = props.isFirst ? LIST_SECTION_RADIUS : 0;
  const bottomRadius = props.isLast ? LIST_SECTION_RADIUS : 0;
  return (
    <View
      className="mx-4 overflow-hidden border-continuous bg-grouped-card"
      style={{
        borderTopLeftRadius: topRadius,
        borderTopRightRadius: topRadius,
        borderBottomLeftRadius: bottomRadius,
        borderBottomRightRadius: bottomRadius,
      }}
    >
      {props.isFirst ? null : (
        <ListRowSeparator
          hasLeading={props.leadingSelection !== undefined || props.showProvider === true}
        />
      )}
      <View
        style={props.minimumHeight === undefined ? undefined : { minHeight: props.minimumHeight }}
        className="min-h-[48px] flex-row items-center pl-4 pr-1 android:pr-0.5"
      >
        <Pressable
          accessibilityLabel={[
            props.option.label,
            props.option.providerLabel,
            props.option.subtitle,
            props.option.notice,
          ]
            .filter(Boolean)
            .join(", ")}
          accessibilityRole="radio"
          accessibilityState={{
            checked: props.selected,
            disabled,
          }}
          className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
          disabled={disabled}
          onPress={props.onPress}
        >
          {props.leadingSelection}
          {props.showProvider ? (
            <View className="size-6 shrink-0 items-center justify-center">
              {badge?.showBadge ? (
                <ProviderInstanceIcon
                  iconUrl={props.option.providerIconUrl}
                  provider={props.option.providerDriver}
                  displayName={badge.displayName}
                  accentColor={badge.accentColor}
                  badgeText={badge.initials}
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
                textRole="body"
                className={cn(
                  "min-w-0 shrink",
                  disabled ? "text-foreground-muted" : "text-foreground",
                )}
                numberOfLines={2}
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
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt({ context: "model is hidden from the picker" })`Hidden`}
                </Text>
              ) : null}
              {props.option.isUnavailable ? (
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt({ context: "model cannot be used" })`Unavailable`}
                </Text>
              ) : null}
            </View>
            {subtitle ? (
              <Text
                textRole="footnote"
                className="text-foreground-muted"
                numberOfLines={props.subtitleNumberOfLines}
              >
                {subtitle}
              </Text>
            ) : null}
            {props.option.notice ? (
              <Text textRole="footnote" className="text-foreground-muted">
                {props.option.notice}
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
            className="min-h-[48px] min-w-[48px] items-center justify-center active:opacity-60"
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
          className="min-h-[48px] min-w-[48px] items-center justify-center active:opacity-60"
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
    </View>
  );
}

export function ChoiceRow(props: ChoiceRowProps) {
  const gt = useGT();
  const defaultText = gt`Default`;
  return (
    <ListChoiceRow
      label={props.label}
      description={props.description}
      descriptionInLabel
      detail={props.isDefault && props.label !== defaultText ? defaultText : undefined}
      selected={props.selected}
      disabled={props.disabled}
      onPress={props.onPress}
    />
  );
}
