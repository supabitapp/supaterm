import { useAtomValue } from "@effect/atom-react";
import {
  type SavedViewIdentity as SavedViewIdentitySchema,
  savedViewNameError,
} from "@supaterm/client-runtime/saved-views";
import { useGT, useMessages, select } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Menu } from "../../../components/ui/Menu";
import * as Dialog from "../../../components/ui/Dialog";
import type { MenuProps } from "../../../components/ui/Menu.types";
import { cn } from "../../../lib/cn";
import { uuidv4 } from "../../../lib/uuid";
import type { Preferences } from "../../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";

type SavedViewIdentity = typeof SavedViewIdentitySchema.Type;
const EMPTY_SAVED_VIEWS: ReadonlyArray<never> = [];

export function SavedViewsMenu<Scope extends object>({
  read,
  write,
  list,
  suggestedName,
  scope,
  matches,
  unavailable,
  onApply,
}: {
  read: (preferences: Preferences) => ReadonlyArray<Scope & SavedViewIdentity> | undefined;
  write: (views: ReadonlyArray<Scope & SavedViewIdentity>) => Partial<Preferences>;
  list: "pullRequest" | "issue";
  suggestedName: string;
  scope: Scope;
  matches: (view: Scope, scope: Scope) => boolean;
  unavailable: (view: Scope) => string | undefined;
  onApply: (view: Scope & SavedViewIdentity) => Promise<void> | void;
}) {
  type SavedView = Scope & SavedViewIdentity;
  const gt = useGT();
  const messages = useMessages();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const ready = AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const views: ReadonlyArray<SavedView> = AsyncResult.isSuccess(preferences)
    ? (read(preferences.value) ?? EMPTY_SAVED_VIEWS)
    : EMPTY_SAVED_VIEWS;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selectedView =
    views.find((view) => view.id === selectedId) ??
    (busy ? undefined : views.find((view) => matches(view, scope)));
  const matchedId = selectedView?.id ?? null;
  if (ready && !busy && selectedId !== matchedId) setSelectedId(matchedId);
  const modified = selectedView !== undefined && !matches(selectedView, scope);

  function deleteView(view: SavedView) {
    void persist((current) => current.filter((item) => item.id !== view.id));
  }

  async function applyView(view: SavedView) {
    const reason = unavailable(view);
    if (reason) {
      Dialog.confirm({
        title: view.name,
        message: reason,
        confirmText: gt`Delete view`,
        destructive: true,
        onConfirm: () => deleteView(view),
      });
      return;
    }
    setBusy(true);
    try {
      await onApply(view);
      setSelectedId(view.id);
    } catch {
      Dialog.alert(
        gt`${select(
          { list },
          {
            pullRequest: "Could not apply PR view",
            other: "Could not apply issue view",
          },
        )}`,
        gt`The device could not save your filters. Try again.`,
      );
    }
    setBusy(false);
  }

  async function persist(
    transform: (current: ReadonlyArray<SavedView>) => ReadonlyArray<SavedView>,
  ) {
    setBusy(true);
    const result = await savePreferences({
      transform: (current) => write(transform(read(current) ?? EMPTY_SAVED_VIEWS)),
    });
    if (result._tag === "Failure") {
      Dialog.alert(
        gt`${select(
          { list },
          {
            pullRequest: "Could not save PR views",
            other: "Could not save issue views",
          },
        )}`,
        gt`The device could not save your views. Try again.`,
      );
    }
    setBusy(false);
    return result._tag === "Success" ? (read(result.value) ?? EMPTY_SAVED_VIEWS) : null;
  }

  function editName(view?: SavedView) {
    Dialog.prompt({
      title: view
        ? gt`${select(
            { list },
            {
              pullRequest: "Rename PR view",
              other: "Rename issue view",
            },
          )}`
        : gt`${select(
            { list },
            {
              pullRequest: "Save PR view",
              other: "Save issue view",
            },
          )}`,
      initialValue: view?.name ?? suggestedName,
      confirmText: gt`Save`,
      onConfirm: (value) => {
        const error = savedViewNameError(value, views, view?.id, messages);
        if (error) {
          Dialog.alert(gt`Could not save view`, error);
          return;
        }
        const id = view?.id ?? uuidv4();
        const name = value.trim();
        void persist((current) => {
          if (savedViewNameError(name, current, id, messages)) return current;
          return view
            ? current.map((item) => (item.id === view.id ? { ...item, name } : item))
            : [...current, { ...scope, id, name }];
        }).then((saved) => {
          if (!saved) return;
          const conflict = savedViewNameError(name, saved, id, messages);
          if (conflict) Dialog.alert(gt`Could not save view`, conflict);
          else if (saved.some((item) => item.id === id)) setSelectedId(id);
        });
      },
    });
  }

  const disabled = !ready || busy;
  const saveLabel = gt`Save current view…`;
  if (views.length === 0) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={saveLabel}
        disabled={disabled}
        onPress={() => editName()}
        className="mx-4 min-h-12 flex-row items-center gap-1.5 border-b border-border-subtle active:opacity-60"
      >
        <SymbolView name="plus" size={15} tintColorClassName="accent-icon-muted" />
        <AppText className="shrink text-sm font-supaterm-medium text-foreground-secondary">
          {saveLabel}
        </AppText>
      </Pressable>
    );
  }

  const menuLabel = gt`${select(
    { list },
    {
      pullRequest: "Saved pull request views",
      other: "Saved issue views",
    },
  )}`;
  const actions: MenuProps["actions"] = [
    ...views.map((view) => ({
      id: `apply:${view.id}`,
      title: view.name,
      state: selectedView?.id === view.id && !modified ? ("on" as const) : ("off" as const),
    })),
    { id: "save", title: saveLabel, image: "plus" },
    ...(selectedView
      ? [
          ...(modified
            ? [{ id: "update", title: gt`Update saved view`, image: "arrow.clockwise" }]
            : []),
          { id: "rename", title: gt`Rename view…`, image: "pencil" },
          {
            id: "delete",
            title: gt`Delete view`,
            image: "trash",
            attributes: { destructive: true },
          },
        ]
      : []),
  ];

  function selectAction(id: string) {
    if (disabled) return;
    const view = views.find((item) => `apply:${item.id}` === id);
    if (view) {
      void applyView(view);
      return;
    }
    if (id === "save") editName();
    else if (id === "rename" && selectedView) editName(selectedView);
    else if (id === "update" && selectedView)
      void persist((current) =>
        current.map((item) => (item.id === selectedView.id ? { ...item, ...scope } : item)),
      );
    else if (id === "delete" && selectedView) deleteView(selectedView);
  }

  const shortcuts = views.slice(0, 3);
  if (selectedView && !shortcuts.includes(selectedView))
    shortcuts[shortcuts.length - 1] = selectedView;

  return (
    <View className="mx-4 flex-row items-center gap-2 border-b border-border-subtle">
      <View accessibilityRole="tablist" className="min-w-0 flex-1 flex-row gap-5">
        {shortcuts.map((view) => {
          const current = selectedView?.id === view.id;
          const changed = current && modified;
          return (
            <Pressable
              key={view.id}
              accessibilityRole="tab"
              accessibilityLabel={changed ? gt`Edited ${{ label: view.name }}` : view.name}
              accessibilityState={{ selected: current, disabled }}
              disabled={disabled}
              onPress={() => void applyView(view)}
              className="min-h-12 min-w-12 shrink flex-row items-center justify-center gap-1 active:opacity-60"
            >
              <AppText
                numberOfLines={1}
                className={cn(
                  "shrink text-sm font-supaterm-semibold",
                  !current && "text-foreground-muted",
                )}
              >
                {view.name}
              </AppText>
              {changed ? <AppText className="text-sm font-supaterm-semibold">*</AppText> : null}
              {current ? (
                <View className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-foreground" />
              ) : null}
            </Pressable>
          );
        })}
      </View>
      <Menu
        title={gt({ context: "saved filter views menu" })`Views`}
        actions={actions.map((action) => ({
          ...action,
          attributes: { ...action.attributes, disabled },
        }))}
        onPressAction={({ nativeEvent }) => selectAction(nativeEvent.event)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={selectedView ? `${menuLabel}, ${selectedView.name}` : menuLabel}
          accessibilityState={{ disabled }}
          disabled={disabled}
          className="min-h-12 min-w-12 items-end justify-center"
        >
          <SymbolView name="ellipsis" size={20} tintColorClassName="accent-icon" />
        </Pressable>
      </Menu>
    </View>
  );
}
