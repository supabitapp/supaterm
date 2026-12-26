import { NativeAppBarExample } from "./NativeAppBarExample";
import { Toast } from "../../components/ui/Toast";
import { Progress } from "../../components/ui/Progress";
import { useNavigation } from "@react-navigation/native";
import { useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { RowAction, RowActions } from "../../components/ui/RowActions";
import { EmptyState } from "../../components/ui/EmptyState";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import { SearchField } from "../../components/ui/SearchField";
import { Notice } from "../../components/ui/Notice";
import { NumberField } from "../../components/ui/NumberField";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SliderRow } from "../../components/ui/SliderRow";
import * as Dialog from "../../components/ui/Dialog";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { MOBILE_THEME_IDS } from "../../lib/mobileTheme";

const CHOICES = [
  { value: "overview", label: "Overview" },
  { value: "activity", label: "Activity" },
];

const LONG_CHOICES = [
  { value: "fixed_time", label: "A una hora" },
  { value: "once", label: "Una vez" },
  { value: "interval", label: "Cada intervalo" },
  { value: "webhook", label: "Al recibir un webhook" },
];

export function ComponentCatalogScreen() {
  const navigation = useNavigation();
  const appearance = useAppearancePreferences();
  const [page, setPage] = useState("controls");
  const [tab, setTab] = useState("overview");
  const [enabled, setEnabled] = useState(true);
  const [value, setValue] = useState(3);
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [sheet, setSheet] = useState(false);
  const [notice, setNotice] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [schedule, setSchedule] = useState("fixed_time");
  const searchRef = useRef<TextInputInstance>(null);
  const announceAction = () => setNotice(true);
  const rowActions = [
    { id: "sign-in", label: "Sign in", primary: true, onPress: announceAction },
    { id: "rename", label: "Rename", onPress: announceAction },
    { id: "remove", label: "Remove", destructive: true, onPress: announceAction },
  ];
  const confirm = () => {
    Dialog.confirm({
      title: "Discard changes?",
      message: "This example only changes local catalog state.",
      confirmText: "Discard",
      destructive: true,
      onConfirm: () => setText(""),
    });
  };
  return (
    <View className="flex-1 bg-screen">
      <AppBar title="UI components" onBack={() => navigation.goBack()} />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16, gap: 20, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-3">
          <AppText className="text-sm text-foreground-muted">Theme preview</AppText>
          <View className="flex-row flex-wrap gap-2">
            {MOBILE_THEME_IDS.filter(
              (id) => id !== "material-you" || appearance.systemColorsAvailable,
            ).map((id) => (
              <Chip
                key={id}
                label={id}
                selected={appearance.themeId === id}
                onPress={() => appearance.setThemeIdForBothAppearances(id)}
              />
            ))}
          </View>
          <SegmentedControl
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
            selected={appearance.themeAppearance}
            onSelect={appearance.setThemeMode}
            size="compact"
          />
        </View>
        <SegmentedControl
          options={[
            { value: "controls", label: "Controls" },
            { value: "forms", label: "Forms" },
            { value: "feedback", label: "Feedback" },
          ]}
          selected={page}
          onSelect={setPage}
          size="compact"
        />
        {page === "controls" ? (
          <>
            <View className="gap-3">
              <AppText className="text-lg font-supaterm-semibold">Lists and selection</AppText>
              <View className="gap-6">
                <ListSection separated footer="Input rows of a form">
                  <ListInputRow label="Name" value={text} onChangeText={setText} />
                  <ListInputRow label="Token" value={text} onChangeText={setText} secret stored />
                </ListSection>
                <ListSection
                  title="Rows"
                  trailing={<RowAction variant="plain" label="Refresh" onPress={announceAction} />}
                  footer="A header action, one accessory per row and a footer."
                  separated
                  separatorInset="text"
                >
                  <ListRow
                    icon="folder"
                    label="Projects"
                    detail="4"
                    onPress={() => setSheet(true)}
                  />
                  <ListRow
                    icon="globe"
                    label="Language"
                    detail="English"
                    accessory="menu"
                    onPress={announceAction}
                  />
                  <ListRow
                    icon="lock"
                    label="Disabled row"
                    detail="Locked"
                    disabled
                    onPress={announceAction}
                  />
                </ListSection>
                <ListSection
                  title="Row actions"
                  footer="One pill for what the row needs now. The rest waits in the menu."
                  separated
                  separatorInset="text"
                >
                  <ListRowLayout
                    icon="server.rack"
                    label="Build server"
                    description="Signed out"
                    accessory={<RowActions name="Build server" actions={rowActions} />}
                  />
                  <ListRowLayout
                    icon="arrow.down.circle"
                    label="Updating"
                    accessory={<RowAction label="Update" loading onPress={announceAction} />}
                  />
                  <ListRowLayout
                    icon="lock"
                    label="Access token"
                    description="Managed by your organization"
                    accessory={<RowAction label="Revoke" disabled onPress={announceAction} />}
                  />
                  <ListActionRow
                    icon="internaldrive"
                    label="Cache"
                    detail="1.2 GB"
                    actionLabel="Clear"
                    onPress={announceAction}
                  />
                  <ListActionRow
                    icon="trash"
                    label="Saved sessions"
                    actionLabel="Delete"
                    tone="danger"
                    onPress={confirm}
                  />
                  <ListActionRow
                    icon={{ ios: "lock.shield", android: "lock" }}
                    label="Permissions"
                    expanded={expanded}
                    onPress={() => setExpanded(!expanded)}
                  />
                </ListSection>
                <ListSection title="Toggles" separated separatorInset="text">
                  <ListToggleRow
                    icon="text.bubble"
                    label="Notifications"
                    description="Updates from your active threads"
                    value={enabled}
                    onValueChange={setEnabled}
                  />
                  <ListToggleRow
                    icon="bell.badge"
                    label="Disabled switch"
                    description="Managed by your organization"
                    disabled
                    value={false}
                    onValueChange={setEnabled}
                  />
                  <ListToggleRow
                    icon="server.rack"
                    label="Mixed"
                    description="Differs between the selected environments"
                    value={null}
                    onValueChange={setEnabled}
                  />
                  <ListToggleRow
                    icon="server.rack"
                    label="Mixed and locked"
                    description="Managed by your organization"
                    disabled
                    value={null}
                    onValueChange={setEnabled}
                  />
                </ListSection>
                <ListSection separated>
                  <View className="p-4">
                    <SegmentedControl
                      variant="card"
                      options={CHOICES}
                      selected={tab}
                      onSelect={setTab}
                      size="compact"
                      role="tab"
                    />
                  </View>
                  <View className="p-4">
                    <SegmentedControl
                      variant="card"
                      options={LONG_CHOICES}
                      selected={schedule}
                      onSelect={setSchedule}
                      size="comfortable"
                    />
                  </View>
                  <ListChoiceRow label="Selected option" selected onPress={announceAction} />
                </ListSection>
                <View>
                  <SelectionRow
                    icon="arrow.triangle.branch"
                    title="main"
                    subtitle="current"
                    selected
                    isFirst
                    onPress={announceAction}
                  />
                  <SelectionRow
                    icon="arrow.triangle.branch"
                    title="feature/auto-reset-redemption-before-expiry-window"
                    selected={false}
                    onPress={announceAction}
                  />
                  <SelectionRow
                    icon="arrow.triangle.branch"
                    title="feature/auto-reset-redemption-before-expiry-window"
                    titleEllipsizeMode="middle"
                    subtitle="remote"
                    selected={false}
                    onPress={announceAction}
                  />
                  <SelectionRow
                    icon="arrow.triangle.branch"
                    title="Disabled picker row"
                    selected={false}
                    disabled
                    isLast
                    onPress={announceAction}
                  />
                </View>
                <ListSection>
                  <ListActionRow
                    icon="trash"
                    label="Discard changes"
                    tone="danger"
                    onPress={confirm}
                  />
                </ListSection>
                <View className="gap-3">
                  <SegmentedControl
                    options={CHOICES}
                    selected={tab}
                    onSelect={setTab}
                    size="compact"
                    role="tab"
                  />
                  <View className="flex-row flex-wrap gap-2">
                    <Chip
                      label="Selected filter"
                      selected={enabled}
                      onPress={() => setEnabled(!enabled)}
                    />
                    <Chip label="Label" size="small" />
                    <Chip label="Disabled" disabled onPress={announceAction} />
                  </View>
                </View>
              </View>
            </View>
            <View className="gap-3">
              <NativeAppBarExample />
              <AppText className="text-lg font-supaterm-semibold">Buttons</AppText>
              <View className="flex-row flex-wrap gap-2">
                <Button label="Primary" tone="primary" onPress={announceAction} />
                <Button label="Secondary" onPress={announceAction} />
                <Button label="Contrast" tone="contrast" onPress={announceAction} />
              </View>
              <View className="flex-row flex-wrap gap-2">
                <Button label="Danger" tone="danger" onPress={announceAction} />
                <Button label="Text" tone="text" onPress={announceAction} />
                <IconButton
                  accessibilityLabel="Open example sheet"
                  icon="plus"
                  variant="tonal"
                  onPress={() => setSheet(true)}
                />
              </View>
              <View className="flex-row flex-wrap gap-2">
                <Button label="Disabled" disabled onPress={announceAction} />
                <Button label="Disabled text" tone="text" disabled onPress={announceAction} />
                <Button label="Loading" loading onPress={announceAction} />
              </View>
              <View className="flex-row flex-wrap gap-2">
                <Button label="Compact" size="compact" onPress={announceAction} />
                <Button label="Compact text" tone="text" size="compact" onPress={announceAction} />
              </View>
            </View>
          </>
        ) : null}
        {page === "forms" ? (
          <View className="gap-3">
            <AppText className="text-lg font-supaterm-semibold">Forms</AppText>
            <AppTextInput
              accessibilityLabel="Example name"
              placeholder="Name"
              value={text}
              onChangeText={setText}
            />
            <View className="flex-row">
              <SearchField
                inputRef={searchRef}
                accessibilityLabel="Search examples"
                clearAccessibilityLabel="Clear examples search"
                placeholder="Search examples"
                value={search}
                onChangeText={setSearch}
                autoFocus={false}
              />
            </View>
            <View className="flex-row items-center justify-between">
              <AppText>Count</AppText>
              <NumberField
                label="Example count"
                min={1}
                max={10}
                value={value}
                onValueChange={setValue}
              />
            </View>
            <ListSection>
              <SliderRow
                icon="textformat.size"
                label="Example slider"
                valueLabel={String(value)}
                min={1}
                max={10}
                step={1}
                value={value}
                onChange={setValue}
              />
            </ListSection>
          </View>
        ) : null}
        {page === "feedback" ? (
          <View className="gap-3">
            <AppText className="text-lg font-supaterm-semibold">Feedback and presentation</AppText>
            <Notice message="This action could not finish. Try again." tone="danger" />
            {notice ? (
              <Toast
                message="Changes are ready to review."
                tone="success"
                action={
                  <Button
                    label="Undo"
                    onPress={() => {
                      setNotice(false);
                      setText("Restored example");
                    }}
                  />
                }
                onDismiss={() => setNotice(false)}
              />
            ) : (
              <Button label="Show notice" onPress={announceAction} />
            )}
            <View className="flex-row flex-wrap gap-2">
              <Button label="Sheet" onPress={() => setSheet(true)} />
              <Button label="Dialog" onPress={confirm} />
              <Button
                label="Alert"
                onPress={() =>
                  Dialog.alert("Example alert", "Choose an action.", [
                    {
                      text: "More info",
                      onPress: () =>
                        Dialog.alert("More information", "This second alert stays open."),
                    },
                    { text: "Cancel", style: "cancel" },
                    { text: "Continue", onPress: announceAction },
                  ])
                }
              />
              <Button
                label="Prompt"
                onPress={() =>
                  Dialog.prompt({
                    title: "Rename example",
                    initialValue: text,
                    confirmText: "Rename",
                    onConfirm: setText,
                  })
                }
              />
              <Menu
                title="Example menu"
                actions={[
                  { id: "copy", title: "Copy", image: "doc.on.doc" },
                  { id: "discard", title: "Discard", attributes: { destructive: true } },
                ]}
                onPressAction={({ nativeEvent }) =>
                  nativeEvent.event === "discard" ? confirm() : announceAction()
                }
              >
                <Chip label="Menu" trailingIcon="chevron.down" />
              </Menu>
            </View>
            <Progress value={0.6} label="Example upload" />
            <Progress label="Connecting" />
            <View className="items-start">
              <FloatingActionButton
                label="New thread"
                icon="plus"
                variant="extended"
                tone="primary"
                onPress={() => setSheet(true)}
              />
            </View>
            <EmptyState
              variant="plain"
              title="Nothing here yet"
              detail="Empty, unavailable and error panes use the plain variant."
              action={<Button label="Try again" onPress={announceAction} />}
            />
          </View>
        ) : null}
      </ScreenScrollView>
      {sheet ? (
        <Sheet title="Example sheet" onClose={() => setSheet(false)}>
          <ScreenScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="p-4"
          >
            <ListSection>
              <ListChoiceRow
                label="Overview"
                selected={tab === "overview"}
                onPress={() => setTab("overview")}
              />
              <ListChoiceRow
                label="Activity"
                selected={tab === "activity"}
                onPress={() => setTab("activity")}
              />
            </ListSection>
          </ScreenScrollView>
        </Sheet>
      ) : null}
    </View>
  );
}
