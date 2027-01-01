import { useAtom, useAtomValue } from "@effect/atom-react";
import type { EnvironmentPresentation } from "@supaterm/client-runtime/connection";
import {
  environmentDraftAtom,
  iconPickerAnchor,
  iconPickerAtom,
  renamingAtom,
} from "@supaterm/client-runtime/environment-editing";
import { resolveEnvironmentNameEdit } from "@supaterm/client-runtime/environment-identity";
import { environmentPageLine } from "@supaterm/client-runtime/environment-page";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { useGT, useMessages } from "gt-react-native";
import { type RefObject, useRef } from "react";
import { Keyboard, Pressable, View, type ViewInstance } from "react-native";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput, PLAIN_INPUT_LINE_STYLE } from "../../components/ui/AppText";
import { ROW_TONE_CLASS_NAMES } from "../../components/ui/ListRowLayout";
import { useNowSecondMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { appAtomRegistry } from "../../state/atom-registry";
import type { useConnectionDiagnosis } from "../connection/ConnectionDiagnosisDetails";
import { startRenaming, type useEnvironmentAccess } from "./environmentActions";

interface HeaderProps {
  readonly presentation: EnvironmentPresentation;
  readonly access: ReturnType<typeof useEnvironmentAccess>;
  readonly retryAt: ReturnType<typeof useConnectionDiagnosis>["state"]["retryAt"];
  readonly saving: boolean;
  readonly onSubmitName: () => void;
  readonly pageRef: RefObject<ViewInstance | null>;
}

export function EnvironmentHeader(props: HeaderProps) {
  return (
    <View className="flex-row items-center gap-4 px-1">
      <MachineIcon {...props} />
      <Name {...props} />
    </View>
  );
}

function MachineIcon({ presentation, access, pageRef }: HeaderProps) {
  const gt = useGT();
  const { entry, serverConfig } = presentation;
  const { environmentId, label } = entry.target;
  const picking = useAtomValue(iconPickerAtom(environmentId)) !== null;
  const tile = useRef<ViewInstance>(null);
  const press = () => {
    Keyboard.dismiss();
    const draft = environmentDraftAtom(environmentId, "name");
    if (appAtomRegistry.get(draft) === label) appAtomRegistry.set(draft, null);
    tile.current?.measureInWindow((x, y, width, height) => {
      pageRef.current?.measureInWindow((pageX, pageY, pageWidth, pageHeight) => {
        appAtomRegistry.set(
          iconPickerAtom(environmentId),
          iconPickerAnchor(
            { x, y, width, height },
            { x: pageX, y: pageY, width: pageWidth, height: pageHeight },
          ),
        );
      });
    });
  };
  return (
    <Pressable
      accessible={access.canChangeIcon}
      accessibilityRole="button"
      accessibilityLabel={gt`Change icon`}
      disabled={!access.canChangeIcon}
      onPress={press}
      className="active:opacity-70"
    >
      <View
        ref={tile}
        collapsable={false}
        className={cn(
          "size-[60px] items-center justify-center rounded-[16px] border-continuous",
          picking ? "bg-icon-tile" : "bg-grouped-card",
          !entry.enabled && "opacity-50",
        )}
      >
        <EnvironmentMachineSymbol
          kind={resolveEnvironmentMachineKind(serverConfig)}
          size={30}
          tintColorClassName="accent-foreground"
        />
      </View>
    </Pressable>
  );
}

const NAME_CLASS_NAME = "text-xl font-supaterm-bold text-foreground";

function Name(props: HeaderProps) {
  const gt = useGT();
  const { presentation, access, saving, onSubmitName } = props;
  const { environmentId, label } = presentation.entry.target;
  const renaming = useAtomValue(renamingAtom(environmentId)) && access.canRename;
  if (renaming) {
    return <NameField environmentId={environmentId} saving={saving} onSubmit={onSubmitName} />;
  }
  return (
    <View className="min-w-0 flex-1 justify-center gap-0.5">
      <Pressable
        accessibilityRole={access.canRename ? "button" : "header"}
        accessibilityLabel={access.canRename ? gt`Rename ${{ environment: label }}` : label}
        disabled={!access.canRename}
        onPress={() => startRenaming(environmentId)}
        className="-my-2.5 min-h-[48px] flex-row items-center gap-2 py-2.5 active:opacity-70"
      >
        <Text className={cn(NAME_CLASS_NAME, "shrink")} numberOfLines={2}>
          {label}
        </Text>
        {access.canRename ? (
          <SymbolView name="pencil" size={16} tintColorClassName="accent-icon-muted" />
        ) : null}
      </Pressable>
      <StatusLine {...props} />
    </View>
  );
}

function NameField(props: {
  readonly environmentId: EnvironmentId;
  readonly saving: boolean;
  readonly onSubmit: () => void;
}) {
  const gt = useGT();
  const draft = environmentDraftAtom(props.environmentId, "name");
  const [name, setName] = useAtom(draft);
  return (
    <AppTextInput
      autoFocus
      accessibilityLabel={gt`Name`}
      value={name ?? ""}
      placeholder={gt`Machine name`}
      editable={!props.saving}
      returnKeyType="done"
      onChange={({ nativeEvent: { text: proposedText, selection } }) => {
        // Edits can arrive faster than renders, so the text before this one is the atom's.
        const text = appAtomRegistry.get(draft);
        if (text === null) return;
        const hint = selection && { afterCaret: proposedText.length - selection.end };
        setName(resolveEnvironmentNameEdit({ text, proposedText, ...hint }));
      }}
      onSubmitEditing={props.onSubmit}
      className={cn(
        NAME_CLASS_NAME,
        "min-h-[48px] flex-1 rounded-[12px] bg-grouped-card px-3 py-1",
      )}
      style={PLAIN_INPUT_LINE_STYLE}
    />
  );
}

function StatusLine({ presentation, access, retryAt }: HeaderProps) {
  const m = useMessages();
  const { entry } = presentation;
  const waiting = entry.enabled && presentation.connection.isError === true && retryAt !== null;
  const nowMs = useNowSecondMs(waiting);
  const line = environmentPageLine(
    presentation,
    access.route,
    waiting ? Math.ceil((retryAt - nowMs) / 1000) : null,
    m,
  );
  return (
    <Text textRole="footnote" className={cn("tabular-nums", ROW_TONE_CLASS_NAMES[line.tone])}>
      {line.text}
    </Text>
  );
}
