import { CheckIcon } from "@supaterm/icons";
import { T } from "gt-react";
import type { ReactNode, Ref } from "react";

import { isImeComposing } from "~/lib/imeComposition";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxSearchInput,
} from "./ui/combobox";

/**
 * A search field over a list, for a dialog whose primary button names the chosen item. Typing and
 * the arrow keys choose, and Enter does what the button says.
 */
export function DialogSearchPicker<Item>(props: {
  readonly items: ReadonlyArray<Item>;
  readonly matches: ReadonlyArray<Item>;
  readonly chosen: Item | undefined;
  readonly itemKey: (item: Item) => string;
  readonly isDisabled?: (item: Item) => boolean;
  readonly renderItem: (item: Item) => ReactNode;
  readonly onChoose: (item: Item) => void;
  readonly onItemClick: (item: Item) => void;
  readonly onSubmit: () => void;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly placeholder: string;
  readonly listLabel: string;
  /** The unfiltered list's height, so the centered dialog does not move while typing. */
  readonly listHeightRem: number;
  readonly inputRef?: Ref<HTMLInputElement>;
  readonly autoFocus?: boolean;
  readonly maxLength?: number;
}) {
  const { itemKey } = props;
  const chosenKey = props.chosen === undefined ? null : itemKey(props.chosen);
  return (
    <div className="rounded-lg border border-border">
      <Combobox
        inline
        open
        autoHighlight
        highlightItemOnHover={false}
        items={props.items}
        filteredItems={props.matches}
        filter={null}
        itemToStringLabel={itemKey}
        isItemEqualToValue={(item, value) => itemKey(item) === itemKey(value)}
        value={props.chosen ?? null}
        onItemHighlighted={(item, { reason }) => {
          if (item && reason === "keyboard") props.onChoose(item);
        }}
      >
        <ComboboxSearchInput
          ref={props.inputRef ?? null}
          autoFocus={props.autoFocus}
          placeholder={props.placeholder}
          maxLength={props.maxLength}
          value={props.query}
          onChange={(event) => props.onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== "Tab") return;
            // Tab would otherwise replay as Enter and submit; here it only moves focus.
            event.preventBaseUIHandler();
            if (event.key === "Tab" || isImeComposing(event)) return;
            event.preventDefault();
            if (!event.repeat) props.onSubmit();
          }}
        />
        <div style={{ minHeight: `min(${props.listHeightRem}rem, 16.5rem, 40dvh)` }}>
          <ComboboxEmpty>
            {props.query.trim() === "" ? null : <T>No matches found.</T>}
          </ComboboxEmpty>
          <ComboboxList
            aria-label={props.listLabel}
            scrollAreaClassName="max-h-[min(16.5rem,40dvh)]"
          >
            {(item: Item) => (
              <ComboboxItem
                key={itemKey(item)}
                value={item}
                disabled={props.isDisabled?.(item) ?? false}
                className="min-h-8 sm:min-h-8"
                onClick={() => props.onItemClick(item)}
              >
                {props.renderItem(item)}
                {itemKey(item) === chosenKey ? (
                  <CheckIcon aria-hidden className="size-3.5 shrink-0" />
                ) : null}
              </ComboboxItem>
            )}
          </ComboboxList>
        </div>
      </Combobox>
    </div>
  );
}
