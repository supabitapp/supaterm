import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  copyOfInstalledTheme,
  readMobileThemeImport,
  setThemeDraftAdvanced,
  setThemeDraftColor,
  themeDraft,
  themeDraftProblem,
  themeDraftSections,
  themeFromDraft,
} from "@supaterm/client-runtime/theme-editor";
import type { ThemeDefinition } from "@supaterm/shared/themePalettes";
import * as Clipboard from "expo-clipboard";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { ScopedTheme, ScopedVariables } from "uniwind";

import { SymbolView } from "../../../../components/ui/AppSymbol";
import { ColorRow } from "../../../../components/ui/ColorRow";
import * as Dialog from "../../../../components/ui/Dialog";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListInputRow } from "../../../../components/ui/ListInputRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { ListToggleRow } from "../../../../components/ui/ListToggleRow";
import { Menu } from "../../../../components/ui/Menu";
import { AppText } from "../../../../components/ui/AppText";
import { SelectionMark } from "../../../../components/ui/SelectionMark";
import { cn } from "../../../../lib/cn";
import { Sheet } from "../../../../components/ui/Sheet";
import {
  type SheetFormHandle,
  SheetFormScrollView,
} from "../../../../components/ui/SheetFormScrollView";
import {
  getCustomMobileThemeVariables,
  type MobileThemeAppearance,
} from "../../../../lib/mobileTheme";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";
import { pickThemeFile } from "../pickThemeFile";

export function CustomThemeMenu(props: {
  readonly theme: ThemeDefinition;
  readonly onEdit: () => void;
}) {
  const gt = useGT();
  const { removeCustomTheme } = useAppearancePreferences();
  const { label } = props.theme;
  return (
    <Menu
      actions={[
        { id: "edit", title: gt`Edit theme` },
        { id: "remove", title: gt`Remove theme`, attributes: { destructive: true } },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "edit") {
          props.onEdit();
          return;
        }
        void Dialog.confirm({
          title: gt`Remove “${{ label }}”?`,
          message: gt`Its colors are deleted from this device.`,
          confirmText: gt({ context: "verb, removes a theme" })`Remove`,
          destructive: true,
          onConfirm: () => removeCustomTheme(props.theme),
        });
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Options for ${{ label }}`}
        hitSlop={8}
        className="size-7 items-center justify-center active:opacity-70"
      >
        <SymbolView
          name="ellipsis"
          size={18}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    </Menu>
  );
}

export function AddThemeRow(props: { readonly disabled: boolean; readonly onCreate: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const { customThemes, saveCustomTheme } = useAppearancePreferences();

  const fail = (cause: unknown) =>
    Dialog.alert(
      gt`Couldn’t add this theme`,
      errorDisplayMessage(cause, m) ?? gt`That theme file is invalid.`,
    );
  const saveAdded = (theme: ThemeDefinition) =>
    void saveCustomTheme(theme, { select: true }).catch(() =>
      Dialog.alert(gt`Could not save the theme.`),
    );
  const add = (source: string, fileName: string | null) => {
    const { theme, replaces } = readMobileThemeImport(source, customThemes, m);
    if (!replaces) {
      saveAdded(theme);
      return;
    }
    Dialog.alert(gt`“${{ label: theme.label }}” is already installed`, undefined, [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: gt`Keep both`,
        onPress: () => {
          try {
            saveAdded(copyOfInstalledTheme(theme, customThemes, fileName));
          } catch (cause) {
            fail(cause);
          }
        },
      },
      { text: gt`Update existing`, onPress: () => saveAdded(theme) },
    ]);
  };
  const addFrom = async (source: "file" | "clipboard") => {
    try {
      if (source === "file") {
        const file = await pickThemeFile();
        if (file !== null) add(file.text, file.name);
        return;
      }
      const text = await Clipboard.getStringAsync();
      if (text.trim() === "") {
        Dialog.alert(gt`Nothing to paste`, gt`Copy a theme’s JSON first.`);
        return;
      }
      add(text, null);
    } catch (cause) {
      fail(cause);
    }
  };

  return (
    <Menu
      actions={[
        { id: "create", title: gt`Create theme` },
        { id: "file", title: gt`Choose file` },
        { id: "clipboard", title: gt`Paste JSON` },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (props.disabled) return;
        if (nativeEvent.event === "create") props.onCreate();
        else void addFrom(nativeEvent.event === "file" ? "file" : "clipboard");
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Add theme`}
        disabled={props.disabled}
        className="bg-grouped-card active:bg-subtle"
      >
        <ListRowLayout icon="plus" label={gt`Add theme`} disabled={props.disabled} />
      </Pressable>
    </Menu>
  );
}

export function ThemeEditorSheet(props: {
  readonly theme: ThemeDefinition | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { customThemes, saveCustomTheme, themeAppearance } = useAppearancePreferences();
  const [initial] = useState(() => themeDraft(props.theme));
  const [draft, setDraft] = useState(initial);
  const [appearance, setAppearance] = useState<MobileThemeAppearance>(() =>
    initial.appearances.includes(themeAppearance)
      ? themeAppearance
      : (initial.appearances[0] ?? "light"),
  );
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(true);
  const scroll = useRef<SheetFormHandle | null>(null);
  const problem = attempted && !saving ? themeDraftProblem(draft, customThemes) : null;
  const canChooseAppearance = draft.appearances.length > 1;

  const save = async () => {
    if (saving) return;
    Keyboard.dismiss();
    setAttempted(true);
    const found = themeDraftProblem(draft, customThemes);
    if (found !== null) {
      if (found.appearance === null) scroll.current?.scrollToSection(0);
      else setAppearance(found.appearance);
      return;
    }
    try {
      const theme = themeFromDraft(draft, m);
      setSaving(true);
      await saveCustomTheme(theme, { select: draft.editing === null });
      setOpen(false);
    } catch (cause) {
      setSaving(false);
      Dialog.alert(gt`Could not save the theme.`, errorDisplayMessage(cause, m) ?? undefined);
    }
  };
  const askToClose =
    draft === initial
      ? undefined
      : () =>
          Dialog.alert(gt`Discard changes?`, gt`Your unsaved changes will be lost.`, [
            { text: gt`Keep editing`, style: "cancel" },
            {
              text: gt`Discard changes`,
              style: "destructive",
              onPress: () => setOpen(false),
            },
          ]);

  return (
    <Sheet
      title={props.theme === null ? gt`Create theme` : gt`Edit theme`}
      fullHeight
      open={open}
      onClose={props.onClose}
      onCloseRequest={askToClose}
      dismissDisabled={saving}
      confirm={{ label: gt`Save`, onPress: () => void save() }}
    >
      <SheetFormScrollView ref={scroll} saving={saving}>
        <ListSection problem={problem?.appearance === null ? m(problem.message) : undefined}>
          <ListInputRow
            label={gt`Name`}
            value={draft.name}
            keyboard="verbatim"
            placeholder={gt`e.g. Rosewood`}
            onChangeText={(name) => setDraft((current) => ({ ...current, name }))}
          />
        </ListSection>
        <View
          accessibilityRole={canChooseAppearance ? "radiogroup" : undefined}
          className="flex-row gap-3"
        >
          {draft.appearances.map((mode) => {
            const selected = mode === appearance;
            const label =
              mode === "light"
                ? gt({ context: "light appearance" })`Light`
                : gt({ context: "dark appearance" })`Dark`;
            const sample = (
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <ScopedTheme theme={mode}>
                  <ScopedVariables
                    variables={getCustomMobileThemeVariables(draft.colors[mode], mode)}
                  >
                    <ThemeSample />
                  </ScopedVariables>
                </ScopedTheme>
              </View>
            );
            if (!canChooseAppearance) {
              return (
                <View key={mode} className="flex-1 gap-2">
                  {sample}
                  <AppText textRole="body" className="text-center font-supaterm-medium">
                    {label}
                  </AppText>
                </View>
              );
            }
            return (
              <Pressable
                key={mode}
                accessibilityRole="radio"
                accessibilityLabel={label}
                accessibilityState={{ checked: selected }}
                className="min-w-0 flex-1 gap-2 active:opacity-70"
                onPress={() => setAppearance(mode)}
              >
                <View
                  className={cn(
                    "rounded-[18px] border-2 p-[3px]",
                    selected ? "border-foreground" : "border-transparent",
                  )}
                >
                  {sample}
                </View>
                <View className="flex-row items-center justify-center gap-1.5">
                  <AppText textRole="body" className="shrink font-supaterm-medium">
                    {label}
                  </AppText>
                  <SelectionMark selected={selected} />
                </View>
              </Pressable>
            );
          })}
        </View>
        <ListSection>
          <ListToggleRow
            label={gt`Edit every color`}
            value={draft.advanced}
            onValueChange={(advanced) =>
              setDraft((current) => setThemeDraftAdvanced(current, advanced))
            }
          />
        </ListSection>
        {themeDraftSections(draft, appearance).map((section, index) => (
          <ListSection
            key={index === 0 ? "colors" : section.id}
            title={section.title === null ? gt`Colors` : m(section.title)}
            separated
            problem={
              index === 0 && problem?.appearance === appearance ? m(problem.message) : undefined
            }
          >
            {section.fields.map((field) => (
              <ColorRow
                key={`${appearance}:${field.role}`}
                label={m(field.label)}
                value={field.value}
                showsValue
                onPick={(color) => {
                  if (color === undefined) return;
                  setDraft((current) => setThemeDraftColor(current, appearance, field.role, color));
                }}
              />
            ))}
          </ListSection>
        ))}
      </SheetFormScrollView>
    </Sheet>
  );
}

function ThemeSample() {
  return (
    <View className="gap-3 overflow-hidden rounded-[13px] border border-border bg-screen p-3">
      <View className="flex-row items-center gap-1.5">
        <SymbolView name="arrow.triangle.branch" size={14} tintColorClassName="accent-icon" />
        <AppText textRole="caption" numberOfLines={1} className="flex-1 font-mono">
          {"main"}
        </AppText>
        <SymbolView name="ellipsis" size={16} tintColorClassName="accent-icon-muted" />
      </View>
      <View className="self-end rounded-xl bg-user-bubble px-2.5 py-1.5">
        <AppText
          textRole="caption"
          numberOfLines={1}
          className="font-mono text-user-bubble-foreground"
        >
          {/* oxlint-disable-next-line supaterm/no-untranslated-copy -- Literal shell command in the theme preview. */}
          {"git status"}
        </AppText>
      </View>
      <View className="gap-1.5">
        <View className="h-1 w-[82%] rounded-full bg-foreground-muted" />
        <View className="h-1 w-[52%] rounded-full bg-foreground-muted" />
      </View>
      <View className="flex-row items-center justify-between rounded-full border border-border bg-card p-1.5">
        <SymbolView name="plus" size={15} tintColorClassName="accent-icon-muted" />
        <View className="size-6 items-center justify-center rounded-full bg-primary">
          <SymbolView name="arrow.up" size={14} tintColorClassName="accent-primary-foreground" />
        </View>
      </View>
    </View>
  );
}
