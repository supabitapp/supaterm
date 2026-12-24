import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { cn } from "../../lib/cn";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SymbolView } from "./AppSymbol";
import { AppText } from "./AppText";
import { Menu } from "./Menu";

export interface RowActionItem {
  readonly id: string;
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  /** Shown as a pill; the others wait in the row's menu. */
  readonly primary?: boolean;
  readonly onPress: () => void;
}

function RowActionLabel(props: {
  readonly label: string;
  readonly className: string;
  readonly loading?: boolean;
}) {
  return (
    <>
      <AppText
        textRole="footnote"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        className={cn(
          "text-center font-supaterm-medium",
          props.className,
          props.loading && "opacity-0",
        )}
      >
        {props.label}
      </AppText>
      {props.loading ? (
        <View className="absolute inset-0 items-center justify-center">
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        </View>
      ) : null}
    </>
  );
}

export function RowActionPill(props: {
  readonly label: string;
  readonly tone?: "danger";
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly className?: string;
}) {
  const danger = props.tone === "danger" && !props.disabled;
  return (
    <View
      className={cn(
        "rounded-full px-3 py-0.5",
        danger ? "bg-danger" : props.disabled ? "bg-subtle-strong" : "bg-foreground/10",
        props.className,
      )}
    >
      <RowActionLabel
        label={props.label}
        loading={props.loading}
        className={
          props.disabled
            ? "text-foreground-muted"
            : danger
              ? "text-danger-foreground"
              : "text-foreground"
        }
      />
    </View>
  );
}

export function RowAction(props: {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly variant?: "tonal" | "plain";
  readonly tone?: "danger";
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly className?: string;
  readonly onPress: () => void;
}) {
  const plain = props.variant === "plain";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{
        disabled: Boolean(props.disabled || props.loading),
        busy: Boolean(props.loading),
      }}
      disabled={Boolean(props.disabled || props.loading)}
      onPress={props.onPress}
      className={cn(
        "-my-2.5 min-h-[44px] shrink justify-center active:opacity-60 android:min-h-[48px]",
        plain ? "px-4" : "max-w-[50%]",
        props.className,
      )}
    >
      {plain ? (
        <RowActionLabel
          label={props.label}
          loading={props.loading}
          className={
            props.disabled
              ? "text-foreground-muted"
              : props.tone === "danger"
                ? "text-danger-foreground"
                : "text-primary-text"
          }
        />
      ) : (
        <RowActionPill
          label={props.label}
          tone={props.tone}
          disabled={props.disabled}
          loading={props.loading}
        />
      )}
    </Pressable>
  );
}

/** One pill for what the row needs now, and a menu with the rest. A lone action needs no menu. */
export function RowActions(props: {
  readonly name: string;
  readonly actions: readonly RowActionItem[];
  /** Even a lone action waits in the menu. */
  readonly menuOnly?: boolean;
}) {
  const gt = useGT();
  const pill =
    props.actions.length === 1 && !props.menuOnly
      ? props.actions[0]
      : props.actions.find((action) => action.primary);
  const rest = props.actions.filter((action) => action !== pill);
  if (props.actions.length === 0) return null;
  return (
    <View
      className={cn(
        "-my-2.5 max-w-[60%] shrink flex-row items-center",
        rest.length > 0 && "-me-[13px] android:-me-[15px]",
      )}
    >
      {pill ? (
        <RowAction
          label={pill.label}
          accessibilityLabel={pill.accessibilityLabel}
          tone={pill.destructive ? "danger" : undefined}
          disabled={pill.disabled}
          className="my-0 max-w-full"
          onPress={pill.onPress}
        />
      ) : null}
      {rest.length === 0 ? null : (
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Actions for ${{ title: props.name }}`}
          actions={rest.map((action) => ({
            id: action.id,
            title: action.label,
            attributes: { destructive: action.destructive, disabled: action.disabled },
          }))}
          onPressAction={({ nativeEvent }) =>
            rest.find((action) => action.id === nativeEvent.event)?.onPress()
          }
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Actions for ${{ title: props.name }}`}
            className="size-[44px] items-center justify-center active:opacity-60 android:size-[48px]"
          >
            <SymbolView
              name={{ ios: "ellipsis", android: "more_vert" }}
              size={18}
              tintColorClassName="accent-icon"
              type="monochrome"
            />
          </Pressable>
        </Menu>
      )}
    </View>
  );
}
