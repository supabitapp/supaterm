import { THREAD_GROUPING_OPTIONS } from "@supaterm/client-runtime/state/thread-grouping";
import type { SidebarProjectGroupingMode } from "@supaterm/contracts";
import { DEFAULT_UNIFIED_SETTINGS, SidebarProjectSortOrder } from "@supaterm/contracts/settings";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages } from "gt-react";
import { useRef } from "react";

import { Select, SelectItem, SelectPopup } from "../ui/select";
import {
  isProjectGroupingEnabled,
  projectGroupingModeFromToggle,
  readLastEnabledProjectGroupingMode,
  rememberEnabledProjectGroupingMode,
} from "./SettingsPanels.logic";
import { SettingsSelectTrigger } from "./SettingsSelectTrigger";
import { SettingsSwitch } from "./SettingsSwitch";
import { SidebarNavigationSettings } from "./SidebarNavigationSettings";
import { SidebarRowLayoutRow } from "./SidebarRowLayoutRow";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const SIDEBAR_PROJECT_SORT_ORDER_LABELS: Record<SidebarProjectSortOrder, string> = {
  updated_at: msg("Last user message"),
  created_at: msg("Created at"),
  manual: msg("Manual"),
};
const isSidebarProjectSortOrder = Schema.is(SidebarProjectSortOrder);

export function SidebarSettingsSection() {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const lastEnabledProjectGroupingMode = useRef<SidebarProjectGroupingMode>(
    readLastEnabledProjectGroupingMode(),
  );

  return (
    <SettingsSection {...searchableSetting("sidebar")}>
      <SidebarNavigationSettings />
      <SettingsRow
        {...searchableSetting("thread-grouping")}
        resetAction={
          settings.sidebarThreadGrouping !== DEFAULT_UNIFIED_SETTINGS.sidebarThreadGrouping ? (
            <SettingResetButton
              label={gt({ context: "setting name in a reset button label" })`thread grouping`}
              onClick={() =>
                updateSettings({
                  sidebarThreadGrouping: DEFAULT_UNIFIED_SETTINGS.sidebarThreadGrouping,
                })
              }
            />
          ) : null
        }
        control={
          <Select
            value={settings.sidebarThreadGrouping}
            onValueChange={(value) => {
              const option = THREAD_GROUPING_OPTIONS.find((entry) => entry.value === value);
              if (option) updateSettings({ sidebarThreadGrouping: option.value });
            }}
          >
            <SettingsSelectTrigger label={gt`Thread grouping`}>
              {m(
                THREAD_GROUPING_OPTIONS.find(
                  (option) => option.value === settings.sidebarThreadGrouping,
                )?.label ?? "",
              )}
            </SettingsSelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {THREAD_GROUPING_OPTIONS.map((option) => (
                <SelectItem hideIndicator key={option.value} value={option.value}>
                  {m(option.label)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        {...searchableSetting("project-grouping")}
        description={<T>Combine matching repositories across environments.</T>}
        resetAction={
          settings.sidebarProjectGroupingMode !==
          DEFAULT_UNIFIED_SETTINGS.sidebarProjectGroupingMode ? (
            <SettingResetButton
              label={gt({ context: "setting name in a reset button label" })`project grouping`}
              onClick={() =>
                updateSettings({
                  sidebarProjectGroupingMode: DEFAULT_UNIFIED_SETTINGS.sidebarProjectGroupingMode,
                })
              }
            />
          ) : null
        }
        control={
          <SettingsSwitch
            checked={isProjectGroupingEnabled(settings.sidebarProjectGroupingMode)}
            onCheckedChange={(checked) => {
              if (!checked && settings.sidebarProjectGroupingMode !== "separate") {
                lastEnabledProjectGroupingMode.current = settings.sidebarProjectGroupingMode;
                rememberEnabledProjectGroupingMode(settings.sidebarProjectGroupingMode);
              }
              updateSettings({
                sidebarProjectGroupingMode: projectGroupingModeFromToggle(
                  checked,
                  lastEnabledProjectGroupingMode.current,
                ),
              });
            }}
            aria-label={gt`Project grouping`}
          />
        }
      />
      <SettingsRow
        {...searchableSetting("project-order")}
        resetAction={
          settings.sidebarProjectSortOrder !== DEFAULT_UNIFIED_SETTINGS.sidebarProjectSortOrder ? (
            <SettingResetButton
              label={gt({ context: "setting name in a reset button label" })`project order`}
              onClick={() =>
                updateSettings({
                  sidebarProjectSortOrder: DEFAULT_UNIFIED_SETTINGS.sidebarProjectSortOrder,
                })
              }
            />
          ) : null
        }
        control={
          <Select
            value={settings.sidebarProjectSortOrder}
            onValueChange={(value) => {
              if (isSidebarProjectSortOrder(value)) {
                updateSettings({ sidebarProjectSortOrder: value });
              }
            }}
          >
            <SettingsSelectTrigger label={gt`Project order`}>
              {m(SIDEBAR_PROJECT_SORT_ORDER_LABELS[settings.sidebarProjectSortOrder])}
            </SettingsSelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {SidebarProjectSortOrder.literals.map((sortOrder) => (
                <SelectItem hideIndicator key={sortOrder} value={sortOrder}>
                  {m(SIDEBAR_PROJECT_SORT_ORDER_LABELS[sortOrder])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SidebarRowLayoutRow />
    </SettingsSection>
  );
}
