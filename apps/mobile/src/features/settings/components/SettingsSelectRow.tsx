import type { MenuAction } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import {
  LIST_ROW_PRESSED_WITHOUT_RIPPLE_CLASS_NAME,
  ListRowLayout,
} from "../../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../../components/ui/ListSection";
import { Menu } from "../../../components/ui/Menu";

/** A label and its value, opening a menu to pick another; plain text while `actions` is empty. */
export function SettingsSelectRow(props: {
  readonly label: string;
  readonly value: string;
  readonly valueIcon?: ReactNode;
  readonly actions: MenuAction[];
  readonly onSelect: (id: string) => void;
  readonly borderTop?: boolean;
}) {
  const gt = useGT();
  const interactive = props.actions.length > 0;
  const row = (
    <ListRowLayout
      label={props.label}
      accessory={
        <View className="max-w-[60%] flex-row items-center gap-3">
          <View className="shrink flex-row items-center gap-2">
            {props.valueIcon}
            <Text textRole="footnote" className="shrink text-right text-foreground-muted">
              {props.value}
            </Text>
          </View>
          {interactive ? (
            <View className="w-[16px] items-center">
              <SymbolView
                name="chevron.down"
                size={14}
                tintColorClassName="accent-chevron"
                type="monochrome"
              />
            </View>
          ) : null}
        </View>
      }
    />
  );
  return (
    <>
      {props.borderTop ? <ListRowSeparator /> : null}
      {interactive ? (
        <Menu
          actions={props.actions}
          onPressAction={({ nativeEvent }) => props.onSelect(nativeEvent.event)}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`${{ label: props.label }}, ${{ value: props.value }}`}
            className={LIST_ROW_PRESSED_WITHOUT_RIPPLE_CLASS_NAME}
          >
            {row}
          </Pressable>
        </Menu>
      ) : (
        row
      )}
    </>
  );
}
