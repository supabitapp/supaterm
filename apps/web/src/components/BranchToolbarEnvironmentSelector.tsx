import { ThreadDetailsComboboxControl } from "./chat/ThreadDetailsControl";
import { ComposerContextLabel } from "./ComposerContextLabel";
import { TooltipShortcutLabel } from "./ui/tooltip";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { PlusIcon, ScaleIcon } from "@supaterm/icons";
import { useAtomValue } from "@effect/atom-react";
import { Fragment, memo, useState } from "react";

import { type EnvironmentOption } from "./BranchToolbar.logic";
import { cn } from "../lib/utils";
import {
  handleHighlightedPinKeyDown,
  isPinnedSectionBoundary,
  useSetEnvironmentPinned,
} from "../hooks/useEnvironmentPin";
import { useOrderWhileOpen } from "../hooks/useOrderWhileOpen";
import { useShortcutLabel } from "../hooks/useShortcutLabel";
import { usePickerShortcuts } from "../hooks/usePickerShortcuts";
import { shortcutLabelForCommand } from "../keybindings";
import { primaryServerKeybindingsAtom } from "../state/server";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "./chat/threadDetailsPanelStyles";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";
import { ProjectPinButton } from "./ProjectPinButton";
import { useComposerMenuProps } from "./chat/composerEventScope";
import {
  Combobox,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxList,
  ComboboxEmpty,
  ComboboxItem,
  useComboboxFilter,
} from "./ui/combobox";
import { Kbd } from "./ui/kbd";
import { T, useGT } from "gt-react";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { textDirection } from "~/textDirection";

interface BranchToolbarEnvironmentSelectorProps {
  autoEnvironmentLabel?: string | undefined;
  onAutoEnvironment?: (() => void) | undefined;
  envLocked: boolean;
  environmentId: EnvironmentId;
  availableEnvironments: readonly EnvironmentOption[];
  onEnvironmentChange?: (environmentId: EnvironmentId) => void;
  displayMode?: "toolbar" | "panel";
  onAddToMachine?: (() => void) | undefined;
}

// Action values cannot collide with server-minted environment IDs.
const AUTO_VALUE = "action:auto";
const ADD_MACHINE_VALUE = "action:add-machine";
const environmentValue = (id: EnvironmentId) => `env:${id}`;

export const BranchToolbarEnvironmentSelector = memo(function BranchToolbarEnvironmentSelector({
  autoEnvironmentLabel,
  onAutoEnvironment,
  envLocked,
  environmentId,
  availableEnvironments,
  onEnvironmentChange,
  displayMode = "toolbar",
  onAddToMachine,
}: BranchToolbarEnvironmentSelectorProps) {
  const gt = useGT();
  const composerFloatingLayerProps = useComposerMenuProps();
  const hostShortcut = useShortcutLabel(displayMode === "toolbar" ? "composer.host" : null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const pinShortcutLabel = shortcutLabelForCommand(keybindings, "thread.pin");
  const setEnvironmentPinned = useSetEnvironmentPinned();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const hostFilter = useComboboxFilter();
  const orderedEnvironments = useOrderWhileOpen(
    availableEnvironments,
    (env) => env.environmentId,
    open,
  );
  const activeEnvironment =
    availableEnvironments.find((env) => env.environmentId === environmentId) ?? null;
  const interactive =
    !envLocked && (onEnvironmentChange !== undefined || onAddToMachine !== undefined);

  const environmentItems = [
    ...(onAutoEnvironment
      ? [{ value: AUTO_VALUE, label: autoEnvironmentLabel ?? gt`Auto balance` }]
      : []),
    ...orderedEnvironments.map((env) => ({
      value: environmentValue(env.environmentId),
      label: env.label,
    })),
    ...(onAddToMachine ? [{ value: ADD_MACHINE_VALUE, label: gt`Add to another machine` }] : []),
  ];
  const filteredEnvironmentItems = environmentItems.filter((item) =>
    hostFilter.contains(item.label, query),
  );
  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) setQuery("");
  };
  const selectEnvironmentItem = (item: (typeof environmentItems)[number]) => {
    if (item.value === ADD_MACHINE_VALUE) onAddToMachine?.();
    else if (item.value === AUTO_VALUE) onAutoEnvironment?.();
    else {
      const environment = availableEnvironments.find(
        (candidate) => environmentValue(candidate.environmentId) === item.value,
      );
      if (environment) onEnvironmentChange?.(environment.environmentId);
    }
  };
  const hostJumpLabels = usePickerShortcuts({
    picker: "host",
    open: open && interactive,
    items: filteredEnvironmentItems,
    keybindings,
    onSelect: (item) => {
      selectEnvironmentItem(item);
      handleOpenChange(false);
    },
  });

  // The static label carries the xs control's height: the context strip has no min-height and the
  // glass seam joining it to the composer assumes a fixed strip height.
  if (!interactive) {
    const lockedRow = (
      <span
        className={cn(
          "inline-flex h-7 min-w-0 max-w-full items-center gap-1 border border-transparent px-1.75 font-normal text-muted-foreground/70 text-sm sm:h-6 sm:text-xs",
          displayMode === "panel" && THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
        )}
        data-composer-context-control
      >
        <EnvironmentMachineIcon
          kind={activeEnvironment?.machine ?? "server"}
          className={displayMode === "panel" ? THREAD_DETAILS_PANEL_ICON_CLASS : "size-3 shrink-0"}
        />
        <ComposerContextLabel displayMode={displayMode}>
          <span dir={activeEnvironment ? textDirection(activeEnvironment.label) : undefined}>
            {activeEnvironment?.label ?? gt`Run on`}
          </span>
        </ComposerContextLabel>
      </span>
    );
    return (
      <SharedTooltipTrigger render={lockedRow} label={activeEnvironment?.label ?? gt`Run on`} />
    );
  }

  const triggerLabel = autoEnvironmentLabel ?? activeEnvironment?.label;
  return (
    <Combobox
      autoHighlight
      open={open}
      onOpenChange={handleOpenChange}
      filteredItems={filteredEnvironmentItems}
      filter={null}
      itemToStringLabel={(item) => item.label}
      itemToStringValue={(item) => item.value}
      value={
        environmentItems.find(
          (item) =>
            item.value === (autoEnvironmentLabel ? AUTO_VALUE : environmentValue(environmentId)),
        ) ?? null
      }
      onValueChange={(item) => {
        if (!item) return;
        selectEnvironmentItem(item);
      }}
      items={environmentItems}
    >
      <SharedTooltipTrigger
        render={
          <ThreadDetailsComboboxControl
            panel={displayMode === "panel"}
            className="min-w-0 max-w-full shrink"
            aria-label={gt`Run on`}
            data-composer-shortcut="composer.host"
            data-composer-context-control
          />
        }
        label={
          <TooltipShortcutLabel shortcut={hostShortcut}>
            {triggerLabel ?? gt`Run on`}
          </TooltipShortcutLabel>
        }
      >
        {autoEnvironmentLabel ? (
          <ScaleIcon
            className={
              displayMode === "panel" ? THREAD_DETAILS_PANEL_ICON_CLASS : "size-3 shrink-0"
            }
            aria-hidden="true"
          />
        ) : (
          <EnvironmentMachineIcon
            kind={activeEnvironment?.machine ?? "server"}
            className={
              displayMode === "panel" ? THREAD_DETAILS_PANEL_ICON_CLASS : "size-3 shrink-0"
            }
          />
        )}
        <ComposerContextLabel displayMode={displayMode}>
          <span dir={triggerLabel ? textDirection(triggerLabel) : undefined}>
            {triggerLabel ?? gt`Run on`}
          </span>
        </ComposerContextLabel>
      </SharedTooltipTrigger>
      <ComboboxPopup
        onKeyDown={(event) =>
          handleHighlightedPinKeyDown(
            event,
            keybindings,
            orderedEnvironments,
            (env) => env.environmentId,
            (env) => setEnvironmentPinned(env.environmentId, !env.pinned),
          )
        }
        {...(displayMode === "toolbar" ? composerFloatingLayerProps : {})}
        {...(displayMode === "panel"
          ? {
              className: "w-(--anchor-width)",
            }
          : {})}
      >
        <ComboboxSearchInput
          autoFocus
          aria-label={gt`Search hosts`}
          placeholder={gt`Search hosts...`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ComboboxEmpty>
          <T>No matches found.</T>
        </ComboboxEmpty>
        <ComboboxList>
          {(item: (typeof environmentItems)[number]) => {
            const envIndex = orderedEnvironments.findIndex(
              (env) => environmentValue(env.environmentId) === item.value,
            );
            const env = orderedEnvironments[envIndex];
            const showPinnedBreak =
              query.length === 0 &&
              isPinnedSectionBoundary(
                orderedEnvironments,
                envIndex,
                (candidate) => candidate.pinned === true,
              );
            return (
              <Fragment key={item.value}>
                {showPinnedBreak ? (
                  <div aria-hidden="true" className="mx-2 my-1 h-px bg-border" />
                ) : null}
                <ComboboxItem value={item} data-pin-item-id={env?.environmentId}>
                  {item.value === ADD_MACHINE_VALUE ? (
                    <PlusIcon className="size-3" />
                  ) : item.value === AUTO_VALUE ? (
                    <ScaleIcon className="size-3" />
                  ) : (
                    <EnvironmentMachineIcon kind={env?.machine ?? "server"} className="size-3" />
                  )}
                  <span className="min-w-0 flex-1 truncate" dir={textDirection(item.label)}>
                    {item.label}
                  </span>
                  {env ? (
                    <ProjectPinButton
                      name={env.label}
                      pinned={env.pinned === true}
                      shortcutLabel={pinShortcutLabel}
                      onToggle={() => setEnvironmentPinned(env.environmentId, !env.pinned)}
                    />
                  ) : null}
                  {hostJumpLabels.has(item) ? (
                    <Kbd variant="plain" aria-hidden>
                      {hostJumpLabels.get(item)}
                    </Kbd>
                  ) : null}
                </ComboboxItem>
              </Fragment>
            );
          }}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
});
