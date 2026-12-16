import type { ComponentProps } from "react";
import { View } from "react-native";
import { useGT } from "gt-react-native";

import { ListRowSeparator } from "../../components/ui/ListSection";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import type { SettingsPageTarget } from "./components/settings-page-targets";

export type SettingsLinkRow = ComponentProps<typeof SettingsRow> & {
  readonly id: string;
  readonly target: SettingsPageTarget;
};

/** Pages that open from a row on another Settings page, like web's sections within a page. */
export function useSettingsSubpages() {
  const gt = useGT();
  const link = (
    target: SettingsPageTarget,
    icon: SettingsLinkRow["icon"],
    label: string,
  ): SettingsLinkRow => ({ id: target, target, icon, label });
  return {
    general: [link("SettingsNavigation", "line.3.horizontal", gt`Navigation tabs`)],
    appearance: [link("SettingsThreadRows", "text.alignleft", gt`Thread rows`)],
    chat: [link("SettingsKeyboard", "keyboard", gt`Keyboard`)],
  };
}

export function SettingsSubpagesSection(props: { readonly rows: readonly SettingsLinkRow[] }) {
  return (
    <SettingsSection>
      {props.rows.map(({ id, ...row }, index) => (
        <View key={id}>
          {index > 0 ? <ListRowSeparator hasLeading /> : null}
          <SettingsRow {...row} />
        </View>
      ))}
    </SettingsSection>
  );
}
