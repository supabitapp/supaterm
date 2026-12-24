import { SymbolView } from "../../components/ui/AppSymbol";
import { ModelRowContent, type ModelRowProps } from "./ThreadSettingsRows.shared";

export function ModelRow(props: ModelRowProps) {
  return (
    <ModelRowContent
      {...props}
      subtitleNumberOfLines={1}
      trailingSelection={
        props.selected ? (
          <SymbolView
            name="checkmark"
            size={18}
            tintColorClassName="accent-primary-text"
            type="monochrome"
            weight="semibold"
          />
        ) : null
      }
    />
  );
}
