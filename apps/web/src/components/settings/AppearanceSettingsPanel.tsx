import type { CSSProperties } from "react";
import { useRef, useState } from "react";
import {
  DEFAULT_UNIFIED_SETTINGS,
  type ChatWidth,
  SidebarProjectSortOrder,
  type SidebarProjectGroupingMode,
  type HtmlPreviewWidth,
  MAX_APPEARANCE_CONTRAST,
  MAX_GLASS_OPACITY,
  MIN_APPEARANCE_CONTRAST,
  MIN_GLASS_OPACITY,
} from "@supaterm/contracts/settings";
import { useCustomThemes } from "../../hooks/useCustomThemes";
import { useTheme } from "../../hooks/useTheme";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { Select, SelectItem, SelectPopup } from "../ui/select";
import { SettingsSwitch } from "./SettingsSwitch";
import { ThemeLibrary } from "./ThemeSettings";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { TypographySection } from "./TypographySettings";
import { THREAD_GROUPING_OPTIONS } from "@supaterm/client-runtime/state/thread-grouping";
import * as Schema from "effect/Schema";
import {
  isProjectGroupingEnabled,
  projectGroupingModeFromToggle,
  readLastEnabledProjectGroupingMode,
  rememberEnabledProjectGroupingMode,
} from "./SettingsPanels.logic";
import { SettingsSelectTrigger } from "./SettingsSelectTrigger";
import { SidebarNavigationSettings } from "./SidebarNavigationSettings";
import { SidebarRowLayoutRow } from "./SidebarRowLayoutRow";
import { ThreadDetailsItemsRow } from "./ThreadDetailsItemsRow";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";

const SIDEBAR_PROJECT_SORT_ORDER_LABELS: Record<SidebarProjectSortOrder, string> = {
  updated_at: msg("Last user message"),
  created_at: msg("Created at"),
  manual: msg("Manual"),
};
const isSidebarProjectSortOrder = Schema.is(SidebarProjectSortOrder);

const CHAT_WIDTH_LABELS: Record<ChatWidth, string | Msg> = {
  comfortable: msg("Comfortable"),
  wide: msg("Wide"),
  full: msg({ context: "chat width" })`Full`,
};

const HTML_PREVIEW_WIDTH_LABELS: Record<HtmlPreviewWidth, string | Msg> = {
  chat: msg({ context: "HTML preview width" })`Match chat`,
  wide: CHAT_WIDTH_LABELS.wide,
  full: CHAT_WIDTH_LABELS.full,
};

function SidebarSection() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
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

export function AppearanceSettingsPanel() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const {
    appearanceMode,
    refreshTheme,
    resolvedTheme,
    setAppearanceMode,
    setTheme,
    setThemeHalf,
    theme,
    themeHalves,
  } = useTheme();
  const customThemes = useCustomThemes();
  const [isImportThemeOpen, setIsImportThemeOpen] = useState(false);
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const glassOpacityRatio =
    (settings.glassOpacity - MIN_GLASS_OPACITY) / (MAX_GLASS_OPACITY - MIN_GLASS_OPACITY);
  const glassOpacitySliderStyle = {
    "--settings-slider-progress": `${glassOpacityRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - glassOpacityRatio}rem`,
  } as CSSProperties;
  const appearanceContrastRatio =
    (settings.appearanceContrast - MIN_APPEARANCE_CONTRAST) /
    (MAX_APPEARANCE_CONTRAST - MIN_APPEARANCE_CONTRAST);
  const appearanceContrastSliderStyle = {
    "--settings-slider-progress": `${appearanceContrastRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - appearanceContrastRatio}rem`,
  } as CSSProperties;

  return (
    <SettingsPageContainer>
      <SettingsSection id="appearance" title={gt`Colors & themes`} variant="plain" hideTitle>
        <div id={searchableSetting("theme").id}>
          <ThemeLibrary
            appearanceMode={appearanceMode}
            customThemes={customThemes}
            initialAppearance={resolvedTheme}
            refreshTheme={refreshTheme}
            isImportOpen={isImportThemeOpen}
            setAppearanceMode={setAppearanceMode}
            setTheme={setTheme}
            setThemeHalf={setThemeHalf}
            theme={theme}
            themeHalves={themeHalves}
            onImportOpenChange={setIsImportThemeOpen}
          />
        </div>
      </SettingsSection>

      <SidebarSection />

      <SettingsSection id="appearance-interface" title={gt`Interface`}>
        <SettingsRow
          {...searchableSetting("setting-appearance-contrast")}
          resetAction={
            settings.appearanceContrast !== DEFAULT_UNIFIED_SETTINGS.appearanceContrast ? (
              <SettingResetButton
                label={gt({ context: "setting name in a reset button label" })`contrast`}
                onClick={() =>
                  updateSettings({
                    appearanceContrast: DEFAULT_UNIFIED_SETTINGS.appearanceContrast,
                  })
                }
              />
            ) : null
          }
          control={
            <div className="flex w-full items-center gap-3 @min-[32rem]/settings-row:w-52">
              <output
                className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                htmlFor="appearance-contrast"
              >
                {settings.appearanceContrast}%
              </output>
              <input
                aria-label={gt`Contrast`}
                className="settings-slider min-w-0 flex-1"
                id="appearance-contrast"
                max={MAX_APPEARANCE_CONTRAST}
                min={MIN_APPEARANCE_CONTRAST}
                onChange={(event) => {
                  const appearanceContrast = Number(event.currentTarget.value);
                  if (
                    Number.isInteger(appearanceContrast) &&
                    appearanceContrast >= MIN_APPEARANCE_CONTRAST &&
                    appearanceContrast <= MAX_APPEARANCE_CONTRAST
                  ) {
                    updateSettings({ appearanceContrast });
                  }
                }}
                step={5}
                style={appearanceContrastSliderStyle}
                type="range"
                value={settings.appearanceContrast}
              />
            </div>
          }
        />

        <SettingsRow
          {...searchableSetting("setting-glass-opacity")}
          description={gt`Applies to menus, dialogs, and the composer.`}
          resetAction={
            settings.glassOpacity !== DEFAULT_UNIFIED_SETTINGS.glassOpacity ? (
              <SettingResetButton
                label={gt({ context: "setting name in a reset button label" })`glass opacity`}
                onClick={() =>
                  updateSettings({ glassOpacity: DEFAULT_UNIFIED_SETTINGS.glassOpacity })
                }
              />
            ) : null
          }
          control={
            <div className="flex w-full items-center gap-3 @min-[32rem]/settings-row:w-52">
              <output
                className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                htmlFor="glass-opacity"
              >
                {settings.glassOpacity}%
              </output>
              <input
                aria-label={gt`Glass opacity`}
                className="settings-slider min-w-0 flex-1"
                id="glass-opacity"
                max={MAX_GLASS_OPACITY}
                min={MIN_GLASS_OPACITY}
                onChange={(event) => {
                  const glassOpacity = Number(event.currentTarget.value);
                  if (
                    Number.isInteger(glassOpacity) &&
                    glassOpacity >= MIN_GLASS_OPACITY &&
                    glassOpacity <= MAX_GLASS_OPACITY
                  ) {
                    updateSettings({ glassOpacity });
                  }
                }}
                step={5}
                style={glassOpacitySliderStyle}
                type="range"
                value={settings.glassOpacity}
              />
            </div>
          }
        />

        <SettingsRow
          {...searchableSetting("shared-panel-width")}
          description={gt`Use one right panel width in every thread. When off, each thread keeps its own width.`}
          resetAction={
            settings.sharedPanelWidth !== DEFAULT_UNIFIED_SETTINGS.sharedPanelWidth ? (
              <SettingResetButton
                label={gt({ context: "setting name in a reset button label" })`shared panel width`}
                onClick={() =>
                  updateSettings({ sharedPanelWidth: DEFAULT_UNIFIED_SETTINGS.sharedPanelWidth })
                }
              />
            ) : null
          }
          control={
            <SettingsSwitch
              checked={settings.sharedPanelWidth}
              onCheckedChange={(checked) => updateSettings({ sharedPanelWidth: Boolean(checked) })}
              aria-label={gt`Use the same right panel width in every thread`}
            />
          }
        />

        <SettingsRow
          {...searchableSetting("chat-width")}
          resetAction={
            settings.chatWidth !== DEFAULT_UNIFIED_SETTINGS.chatWidth ? (
              <SettingResetButton
                label={gt({ context: "setting name in a reset button label" })`chat width`}
                onClick={() => updateSettings({ chatWidth: DEFAULT_UNIFIED_SETTINGS.chatWidth })}
              />
            ) : null
          }
          control={
            <Select
              value={settings.chatWidth}
              onValueChange={(value) => {
                if (value === "comfortable" || value === "wide" || value === "full")
                  updateSettings({ chatWidth: value });
              }}
            >
              <SettingsSelectTrigger label={gt`Chat width`}>
                {m(CHAT_WIDTH_LABELS[settings.chatWidth])}
              </SettingsSelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="comfortable">{gt`Comfortable (default)`}</SelectItem>
                <SelectItem value="wide">{m(CHAT_WIDTH_LABELS.wide)}</SelectItem>
                <SelectItem value="full">{m(CHAT_WIDTH_LABELS.full)}</SelectItem>
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          {...searchableSetting("html-preview-width")}
          description={gt`Let HTML previews in a chat grow wider than its messages, which stay centered.`}
          resetAction={
            settings.htmlPreviewWidth !== DEFAULT_UNIFIED_SETTINGS.htmlPreviewWidth ? (
              <SettingResetButton
                label={gt`HTML preview width`}
                onClick={() =>
                  updateSettings({ htmlPreviewWidth: DEFAULT_UNIFIED_SETTINGS.htmlPreviewWidth })
                }
              />
            ) : null
          }
          control={
            <Select
              value={settings.htmlPreviewWidth}
              onValueChange={(value) => {
                if (value === "chat" || value === "wide" || value === "full")
                  updateSettings({ htmlPreviewWidth: value });
              }}
            >
              <SettingsSelectTrigger label={gt`HTML preview width`}>
                {m(HTML_PREVIEW_WIDTH_LABELS[settings.htmlPreviewWidth])}
              </SettingsSelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="chat">{gt`Match chat (default)`}</SelectItem>
                <SelectItem value="wide">{m(HTML_PREVIEW_WIDTH_LABELS.wide)}</SelectItem>
                <SelectItem value="full">{m(HTML_PREVIEW_WIDTH_LABELS.full)}</SelectItem>
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          {...searchableSetting("usage-limits-show-used")}
          description={
            <T>
              Fill usage limit bars from 0% to 100% used instead of draining the remaining
              allowance.
            </T>
          }
          resetAction={
            settings.usageLimitsShowUsed !== DEFAULT_UNIFIED_SETTINGS.usageLimitsShowUsed ? (
              <SettingResetButton
                label={gt({
                  context: "setting name in a reset button label",
                })`usage limit bar direction`}
                onClick={() =>
                  updateSettings({
                    usageLimitsShowUsed: DEFAULT_UNIFIED_SETTINGS.usageLimitsShowUsed,
                  })
                }
              />
            ) : null
          }
          control={
            <SettingsSwitch
              checked={settings.usageLimitsShowUsed}
              onCheckedChange={(checked) =>
                updateSettings({ usageLimitsShowUsed: Boolean(checked) })
              }
              aria-label={gt`Show usage consumed`}
            />
          }
        />
        <ThreadDetailsItemsRow />
        <SettingsRow
          {...searchableSetting("math-rendering")}
          description={gt`Typeset LaTeX math, such as $x^2$ or \\[x^2\\], in messages and Markdown previews. The composer keeps TeX source editable.`}
          resetAction={
            settings.mathRenderingEnabled !== DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled ? (
              <SettingResetButton
                label={gt({ context: "setting name in a reset button label" })`math rendering`}
                onClick={() =>
                  updateSettings({
                    mathRenderingEnabled: DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled,
                  })
                }
              />
            ) : null
          }
          control={
            <SettingsSwitch
              checked={settings.mathRenderingEnabled}
              onCheckedChange={(checked) =>
                updateSettings({ mathRenderingEnabled: Boolean(checked) })
              }
              aria-label={gt`Render math`}
            />
          }
        />
      </SettingsSection>

      <TypographySection />
    </SettingsPageContainer>
  );
}
