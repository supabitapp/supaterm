import { foldSearchText } from "@supaterm/shared/path";
import { useLegendListRef } from "~/hooks/useLegendListRef";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { CheckIcon } from "@supaterm/icons";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import {
  cssFontFamilies,
  fontFamilyLabel,
  isMonospaceFamily,
  queryInstalledFontFamilies,
  SYSTEM_SANS_FONT_FAMILY,
} from "../../appearanceFonts";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxSearchInput,
  ComboboxItem,
  ComboboxListVirtualized,
  ComboboxPopup,
  ComboboxTrigger,
} from "../ui/combobox";
import { SelectButton } from "../ui/select";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { T, useGT, useMessages } from "gt-react";

const DEFAULT_FONT_VALUE = "__default__";

function supportsFontEnumeration(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as { queryLocalFonts?: unknown }).queryLocalFonts === "function"
  );
}

type FontEnumerationState =
  | { readonly status: "unknown" }
  | { readonly status: "granted"; readonly families: readonly string[] }
  | { readonly status: "unavailable" };

let enumerationState: FontEnumerationState = supportsFontEnumeration()
  ? { status: "unknown" }
  : { status: "unavailable" };
const enumerationListeners = new Set<() => void>();

function subscribeToEnumeration(listener: () => void): () => void {
  probeAlreadyGrantedPermission();
  enumerationListeners.add(listener);
  return () => enumerationListeners.delete(listener);
}

function readEnumerationState(): FontEnumerationState {
  return enumerationState;
}

let enumerationLoad: Promise<void> | null = null;

/** Query installed fonts; call from a user gesture (the permission prompt needs one). */
export function discoverInstalledFonts(): void {
  if (enumerationState.status !== "unknown" || enumerationLoad !== null) return;
  enumerationLoad = queryInstalledFontFamilies().then((result) => {
    enumerationState =
      result.status === "granted"
        ? { status: "granted", families: result.families }
        : { status: "unavailable" };
    enumerationLoad = null;
    for (const listener of enumerationListeners) listener();
  });
}

let grantedProbeStarted = false;

/**
 * Electron's default permission handler approves silently (it has no prompt
 * UI), and a browser that granted once reports "granted" on later visits — in
 * both, no user gesture is needed.
 */
function probeAlreadyGrantedPermission(): void {
  if (grantedProbeStarted || enumerationState.status !== "unknown") return;
  grantedProbeStarted = true;
  const permissions = typeof navigator !== "undefined" ? navigator.permissions : undefined;
  if (typeof permissions?.query !== "function") return;
  permissions.query({ name: "local-fonts" as PermissionName }).then(
    (status) => {
      if (status.state === "granted") discoverInstalledFonts();
    },
    () => {},
  );
}

export function useFontEnumeration(): FontEnumerationState {
  return useSyncExternalStore(subscribeToEnumeration, readEnumerationState);
}

export function FontFamilyPicker({
  ariaLabel,
  defaultFamily,
  selectedFamily,
  requireMonospace = false,
  initialOpen = false,
  onSelect,
}: {
  ariaLabel: string;
  defaultFamily: string;
  selectedFamily: string;
  requireMonospace?: boolean;
  initialOpen?: boolean;
  onSelect: (family: string) => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Open after mount rather than mounting open: a popup that first renders in
  // its open state never receives Base UI's entrance style baseline, so the
  // exit transition on close has no style delta, never fires transitionend,
  // and the popup lingers on screen forever.
  const openIfRequestedAtMount = useEffectEvent(() => {
    if (initialOpen) setOpen(true);
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- opens the Base UI popup after its first closed commit so the entrance transition is recorded
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- opens the picker on mount when the caller asked for it
    openIfRequestedAtMount();
  }, []);
  const listRef = useRef<LegendListRef | null>(null);
  const [listHeight, setListHeight] = useState(288);
  const handleMetricsChange = () => {
    const metrics = listRef.current?.getState();
    if (metrics) setListHeight(Math.min(metrics.contentLength, 288));
  };
  const scrollRef = useLegendListRef(listRef, handleMetricsChange);
  const enumeration = useFontEnumeration();

  const families = enumeration.status === "granted" ? enumeration.families : [];

  const defaultLabel = gt({ context: "marks the default font" })`default`;
  const items = (() => {
    const needle = foldSearchText(query.trim());
    const matches = (family: string) =>
      needle.length === 0 || foldSearchText(fontFamilyLabel(family, messages)).includes(needle);
    const result: string[] = [];
    if (matches(defaultFamily) || foldSearchText(defaultLabel).includes(needle)) {
      result.push(DEFAULT_FONT_VALUE);
    }
    if (!requireMonospace && matches(SYSTEM_SANS_FONT_FAMILY)) {
      result.push(SYSTEM_SANS_FONT_FAMILY);
    }
    result.push(...families.filter(matches));
    return result;
  })();

  const selectedValue = selectedFamily.length === 0 ? DEFAULT_FONT_VALUE : selectedFamily;

  const handlePick = (value: string) => {
    setOpen(false);
    if (value !== DEFAULT_FONT_VALUE && requireMonospace && !isMonospaceFamily(value)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`"${{ font: value }}" isn't monospace`,
          description: gt`Code and terminal need a fixed-width font, so the current font was kept.`,
        }),
      );
      return;
    }
    onSelect(value === DEFAULT_FONT_VALUE ? "" : value);
  };

  const renderItem = (item: string, index: number) => {
    const isDefault = item === DEFAULT_FONT_VALUE;
    const family = isDefault ? defaultFamily : item;
    return (
      <ComboboxItem hideIndicator index={index} key={item} value={item}>
        <div className="flex w-full min-w-0 items-center justify-between gap-2">
          <span
            className="min-w-0 truncate"
            style={{ fontFamily: cssFontFamilies(family) ?? undefined }}
          >
            {fontFamilyLabel(family, messages)}
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {isDefault ? (
              <span className="text-3xs text-muted-foreground/60">{defaultLabel}</span>
            ) : null}
            {item === selectedValue ? (
              <CheckIcon className="size-3.5 text-muted-foreground" />
            ) : null}
          </span>
        </div>
      </ComboboxItem>
    );
  };

  const extraData = { items, selectedValue, defaultFamily };

  return (
    <Combobox
      items={items}
      filteredItems={items}
      autoHighlight
      virtualized
      open={open}
      onOpenChange={setOpen}
      // Clearing on open would leave the selection highlight matched against the stale filtered list;
      // clearing on close-start would show the full list for a frame before the popup is gone.
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) setQuery("");
      }}
      value={selectedValue}
      onValueChange={(next) => {
        if (typeof next === "string") handlePick(next);
      }}
      onItemHighlighted={(_value, eventDetails) => {
        if (!open || eventDetails.index < 0 || eventDetails.reason !== "keyboard") return;
        void listRef.current?.scrollIndexIntoView?.({ index: eventDetails.index, animated: false });
      }}
    >
      <ComboboxTrigger
        aria-label={ariaLabel}
        render={<SelectButton size="sm" className="min-w-0" />}
      >
        {fontFamilyLabel(selectedFamily.length === 0 ? defaultFamily : selectedFamily, messages)}
      </ComboboxTrigger>
      <ComboboxPopup align="end" className="flex w-72 flex-col">
        <ComboboxSearchInput
          placeholder={gt`Search fonts…`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <ComboboxEmpty>
            <T>No fonts found.</T>
          </ComboboxEmpty>
          {/* Short windows cap the popup; every level down to the list must shrink or rows are clipped unreachably. */}
          <div className="relative flex min-h-0 max-h-72 w-full flex-1 flex-col overflow-hidden">
            <ComboboxListVirtualized className="flex min-h-0 flex-col">
              <LegendList<string>
                ref={scrollRef}
                data={items}
                dataKey={query}
                initialScrollOffset={0}
                // Base UI selects virtualized rows by index; rerender surviving items when filtering changes
                // their indices.
                extraData={extraData}
                keyExtractor={(item) => item}
                renderItem={({ item, index }) => renderItem(item, index)}
                recycleItems={false}
                estimatedItemSize={30}
                drawDistance={360}
                onScroll={handleMetricsChange}
                onLayout={handleMetricsChange}
                onReady={handleMetricsChange}
                className="min-h-0"
                style={{ height: listHeight }}
              />
            </ComboboxListVirtualized>
          </div>
        </div>
      </ComboboxPopup>
    </Combobox>
  );
}
