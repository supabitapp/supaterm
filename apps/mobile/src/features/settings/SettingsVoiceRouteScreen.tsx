import { msg, useGT, useMessages, type Msg, type M } from "gt-react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { useState } from "react";
import { Linking, Platform, useWindowDimensions, View } from "react-native";
import Reanimated, { ReduceMotion, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { type AppSymbolName } from "../../components/ui/AppSymbol";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { makePermissionStatusAtom } from "../../lib/permissionStatusAtom";
import {
  isMicrophoneDevice,
  type MicrophoneEntry,
  type MicrophoneKind,
  microphoneEntryKey,
} from "@supaterm/client-runtime/microphone-priority";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import * as Dialog from "../../components/ui/Dialog";
import { useEnvironments, type EnvironmentPresentation } from "../../state/environments";
import { environmentActionLabelsAtom } from "../../state/presentation";
import {
  chooseVoiceDestination,
  cloudVoiceConnectionAtom,
  localVoiceTranscriberAtom,
  voiceConnectionAtom,
  voiceGrantAtom,
  hasEnvironmentVoiceCapture,
} from "../voice-input/voiceDestination";
import { LocalModelChoice, ModelMemorySection } from "./VoiceModelSection";
import { CloudVoiceChoice, cloudDestinationLabel } from "./CloudVoiceSection";
import type { VoiceGrant } from "../voice-input/voiceGrantStorage";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { SettingsDragHandle } from "./components/SettingsDragHandle";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import {
  DEFAULT_DICTATION_AUDIO_MODE,
  type DictationAudioMode,
  isDictationAudioMode,
} from "../../persistence/mobile-preferences";
import { SettingsSelectRow } from "./components/SettingsSelectRow";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { deviceMicrophoneOrder } from "../voice-input/VoiceInputProvider";

type MicrophonePermission = "checking" | "granted" | "ask" | "denied";

function toMicrophonePermission(response: {
  readonly granted: boolean;
  readonly canAskAgain: boolean;
}): MicrophonePermission {
  return response.granted ? "granted" : response.canAskAgain ? "ask" : "denied";
}

const readMicrophonePermission = () =>
  getRecordingPermissionsAsync().then(toMicrophonePermission, (): MicrophonePermission => "ask");

const microphonePermissionAtom = makePermissionStatusAtom<MicrophonePermission>({
  label: "mobile:microphone-permission",
  initial: "checking",
  read: readMicrophonePermission,
});

function useMicrophonePermission() {
  const permission = useAtomValue(microphonePermissionAtom);
  const setPermission = useAtomSet(microphonePermissionAtom);
  const request = () =>
    void requestRecordingPermissionsAsync()
      .then(toMicrophonePermission, readMicrophonePermission)
      .then(setPermission);
  return { permission, request };
}

const KINDS: Record<
  MicrophoneKind,
  {
    readonly label: string | Msg;
    readonly row: string;
    readonly rowDescription: string;
    readonly icon: AppSymbolName;
  }
> = {
  wired: {
    label: msg({ context: "microphone connection type" })`Wired`,
    row: msg("Other wired"),
    rowDescription: msg("Headsets and USB microphones not listed here"),
    icon: "cable.connector",
  },
  bluetooth: {
    label: msg("Bluetooth"),
    row: msg("Other Bluetooth"),
    rowDescription:
      Platform.OS === "android"
        ? msg("Earbuds, headsets, and cars, including Android Auto, not listed here")
        : msg("AirPods, headsets, and cars not listed here"),
    icon: "headphones",
  },
  builtIn: {
    label: msg({ context: "microphone connection type" })`Built-in`,
    row: msg("Built-in microphone"),
    rowDescription: msg("Built-in and wired microphones work best for dictation"),
    icon: "iphone",
  },
  carPlay: {
    label: "CarPlay",
    row: "CarPlay",
    rowDescription: msg("The car’s microphone"),
    icon: "car",
  },
};

const UNAVAILABLE_EXPLANATION =
  Platform.OS === "android"
    ? msg(
        "Dictation on this device needs Android 12 or later and Google speech services that support your language. Your keyboard’s voice typing is separate.",
      )
    : msg(
        "Dictation on this device needs iOS 26 or later, a supported device, and a supported language. Your keyboard’s dictation is separate.",
      );

function saveDestination(id: EnvironmentId | null, m: M) {
  try {
    chooseVoiceDestination(id);
  } catch {
    Dialog.alert(
      m(msg("Could not save transcription choice")),
      m(
        msg(
          "Dictation on an environment is off for this session. Save again before closing the app, or your previous choice may return when it restarts.",
        ),
      ),
    );
  }
}

function EnvironmentChoice({
  environment,
  grant,
  onCloudOnly,
}: {
  environment: EnvironmentPresentation;
  grant: VoiceGrant | null;
  /** Called instead of a local grant when the environment only offers cloud transcription. */
  onCloudOnly: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const id = environment.environmentId;
  const local = useAtomValue(voiceConnectionAtom(id)) !== null;
  const cloud = useAtomValue(cloudVoiceConnectionAtom(id)) !== null;
  const destination = grant?.destination.environmentId === id ? grant.destination : null;
  const label = useAtomValue(environmentActionLabelsAtom).get(id) ?? environment.label;
  return (
    <ListChoiceRow
      label={label}
      selected={destination !== null}
      disabled={!local && !cloud}
      description={
        environment.connection.phase !== "connected"
          ? gt`Not connected`
          : !local && !cloud
            ? gt`Transcription unavailable`
            : destination?.kind === "cloud"
              ? cloudDestinationLabel(destination)
              : destination || !cloud
                ? gt`Local model`
                : local
                  ? gt`Local model or cloud provider`
                  : gt`Cloud provider`
      }
      separated
      onPress={() => {
        if (destination) return;
        if (!local) return onCloudOnly();
        Dialog.confirm({
          title: gt`Send microphone audio to ${{ environment: label }}?`,
          message: gt`Finished recordings will be sent to ${{ environment: label }} for transcription. You can switch back to This device at any time.`,
          confirmText: gt`Use environment`,
          onConfirm: () => saveDestination(id, m),
        });
      }}
    />
  );
}

/** How the selected environment transcribes: its own model or a cloud provider. */
function EnvironmentMethodSections({
  environment,
  grant,
  cloudOpen,
  onCloudOpenChange,
}: {
  environment: EnvironmentPresentation;
  grant: VoiceGrant | null;
  cloudOpen: boolean;
  onCloudOpenChange: (open: boolean) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const id = environment.environmentId;
  const destination = grant?.destination.environmentId === id ? grant.destination : null;
  const cloudCapable =
    environment.serverConfig?.environment.capabilities.cloudVoiceTranscription === true ||
    destination?.kind === "cloud";
  return (
    <>
      <SettingsSection title={gt`Method on ${{ environment: environment.label }}`}>
        <LocalModelChoice
          environmentId={id}
          label={environment.label}
          selected={destination?.kind === "environment"}
          // The user already agreed to send audio to this environment.
          onSelect={() => saveDestination(id, m)}
        />
        {cloudCapable ? (
          <CloudVoiceChoice
            environment={environment}
            active={destination?.kind === "cloud" ? destination : null}
            open={cloudOpen}
            onOpenChange={onCloudOpenChange}
          />
        ) : null}
      </SettingsSection>
      <ModelMemorySection environmentId={id} label={environment.label} />
    </>
  );
}

export function SettingsVoiceRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const transcriber = useAtomValue(localVoiceTranscriberAtom);
  const grant = useAtomValue(voiceGrantAtom);
  const { environments, isReady } = useEnvironments();
  const grantEnvironment = grant
    ? environments.find(
        (environment) => environment.environmentId === grant.destination.environmentId,
      )
    : undefined;
  // An environment whose cloud sheet is open; it may not hold the grant yet.
  const [cloudSheet, setCloudSheet] = useState<EnvironmentId | null>(null);
  // A sheet whose environment lost cloud transcription is gone, so its pending choice is too.
  const sheetEnvironment = environments.find(
    (environment) =>
      environment.environmentId === cloudSheet &&
      environment.serverConfig?.environment.capabilities.cloudVoiceTranscription === true,
  );
  const methodEnvironment = sheetEnvironment ?? grantEnvironment;
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const ready = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const preferences = AsyncResult.getOrElse(preferencesResult, () => null);
  const entries = deviceMicrophoneOrder(preferences?.microphonePriority);
  const audioMode = preferences?.dictationAudioMode ?? DEFAULT_DICTATION_AUDIO_MODE;
  const audioLabels = {
    mixWithOthers: gt`Keep media playing`,
    duckOthers: gt`Lower volume`,
    doNotMix: gt`Pause media`,
  } satisfies Record<DictationAudioMode, string>;
  const { permission, request: requestPermission } = useMicrophonePermission();
  const [drag, setDrag] = useState<{ readonly key: string; readonly translation: number } | null>(
    null,
  );
  const [rowHeight, setRowHeight] = useState(0);
  // Each drop remounts the rows so the new order and the cleared offsets land in one frame.
  const [drops, setDrops] = useState(0);

  // Transforms apply to the stored order, so a device recorded meanwhile is kept.
  const move = (key: string, steps: number) => {
    void savePreferences({
      transform: (current) => {
        const next = [...deviceMicrophoneOrder(current.microphonePriority)];
        const from = next.findIndex((entry) => microphoneEntryKey(entry) === key);
        const to = Math.min(next.length - 1, Math.max(0, from + steps));
        if (from === -1 || from === to) return {};
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved!);
        return { microphonePriority: next };
      },
    });
  };
  const forget = (key: string) => {
    void savePreferences({
      transform: (current) => ({
        microphonePriority: deviceMicrophoneOrder(current.microphonePriority).filter(
          (entry) => microphoneEntryKey(entry) !== key,
        ),
      }),
    });
  };
  const dropSteps = (from: number, translation: number) =>
    rowHeight === 0
      ? 0
      : Math.min(entries.length - 1, Math.max(0, from + Math.round(translation / rowHeight))) -
        from;

  const dragFrom =
    drag === null ? -1 : entries.findIndex((entry) => microphoneEntryKey(entry) === drag.key);
  const dragTo = drag === null ? -1 : dragFrom + dropSteps(dragFrom, drag.translation);

  return (
    <SettingsScreen title={gt`Voice`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection>
          <SettingsSwitchRow
            label={gt`Enable dictation`}
            value={
              !AsyncResult.isSuccess(preferencesResult) ||
              preferencesResult.value.dictationEnabled !== false
            }
            disabled={!ready}
            onValueChange={(dictationEnabled) => void savePreferences({ dictationEnabled })}
          />
          <SettingsSelectRow
            borderTop
            label={gt`While dictating`}
            value={audioLabels[audioMode]}
            actions={
              ready
                ? Object.entries(audioLabels).map(([id, title]) => ({
                    id,
                    title,
                    state: id === audioMode ? "on" : "off",
                  }))
                : []
            }
            onSelect={(id) => {
              if (isDictationAudioMode(id)) void savePreferences({ dictationAudioMode: id });
            }}
          />
          {permission === "ask" || permission === "denied" ? (
            <>
              <ListRowSeparator />
              <SettingsActionRow
                label={gt`Allow microphone access`}
                accessibilityLabel={
                  permission === "ask" ? gt`Allow microphone access` : gt`Open Settings`
                }
                description={
                  permission === "ask"
                    ? gt`Allow microphone access to record and to see your microphones.`
                    : gt`Turn on microphone access for ${{ product: "Supaterm" }} in Settings to use voice input.`
                }
                actionLabel={permission === "ask" ? gt`Allow` : gt`Open Settings`}
                onPress={
                  permission === "ask" ? requestPermission : () => void Linking.openSettings()
                }
              />
            </>
          ) : null}
        </SettingsSection>
        <SettingsSection
          title={gt`Transcribe on`}
          footer={!grant && transcriber === null ? m(UNAVAILABLE_EXPLANATION) : undefined}
        >
          <ListChoiceRow
            label={gt`This device`}
            description={
              transcriber === null ? gt`Transcription unavailable` : gt`Audio stays on this device`
            }
            selected={!grant}
            onPress={() => {
              setCloudSheet(null);
              saveDestination(null, m);
            }}
          />
          {hasEnvironmentVoiceCapture &&
            environments.map((environment) => (
              <EnvironmentChoice
                key={environment.environmentId}
                environment={environment}
                grant={grant}
                onCloudOnly={() => setCloudSheet(environment.environmentId)}
              />
            ))}
          {isReady && grant && !grantEnvironment ? (
            <ListChoiceRow
              label={gt`Previously selected environment`}
              description={gt`No longer paired`}
              separated
              selected
              disabled
              onPress={() => {}}
            />
          ) : null}
        </SettingsSection>
        {hasEnvironmentVoiceCapture && methodEnvironment ? (
          <EnvironmentMethodSections
            environment={methodEnvironment}
            grant={grant}
            cloudOpen={cloudSheet === methodEnvironment.environmentId}
            onCloudOpenChange={(open) =>
              setCloudSheet(open ? methodEnvironment.environmentId : null)
            }
          />
        ) : null}
        <SettingsSection
          title={gt`Preferred order`}
          footer={
            Platform.OS === "android"
              ? gt`Voice input uses the first connected microphone in this list. A wired or Bluetooth microphone is added by name the first time you dictate with it connected; until then it falls under Other. Swipe left on a named microphone to forget it. Android may still use a different microphone if the preferred one can’t be routed.`
              : gt`Voice input uses the first connected microphone in this list. A wired microphone, or a Bluetooth one when Bluetooth is above the built-in microphone, is added by name the first time you dictate with it connected; until then it falls under Other. Swipe left on a named microphone to forget it.`
          }
        >
          {entries.map((entry, index) => {
            const key = microphoneEntryKey(entry);
            const shift =
              dragFrom === -1 || index === dragFrom
                ? 0
                : dragFrom < dragTo && index > dragFrom && index <= dragTo
                  ? -rowHeight
                  : dragFrom > dragTo && index < dragFrom && index >= dragTo
                    ? rowHeight
                    : 0;
            return (
              <MicrophoneRow
                key={`${key}:${drops}`}
                entry={entry}
                position={index + 1}
                count={entries.length}
                reorderable={ready}
                offset={index === dragFrom ? (drag?.translation ?? 0) : shift}
                lifted={index === dragFrom}
                onHeight={setRowHeight}
                onDragStart={() => setDrag({ key, translation: 0 })}
                onDragMove={(translation) => setDrag({ key, translation })}
                onDragEnd={(translation, cancelled) => {
                  setDrag(null);
                  setDrops((count) => count + 1);
                  if (!cancelled) move(key, dropSteps(index, translation));
                }}
                onStep={(direction) => move(key, direction === "up" ? -1 : 1)}
                onForget={isMicrophoneDevice(entry) ? () => forget(key) : undefined}
              />
            );
          })}
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}

function MicrophoneRow(props: {
  readonly entry: MicrophoneEntry;
  readonly position: number;
  readonly count: number;
  readonly reorderable: boolean;
  readonly offset: number;
  readonly lifted: boolean;
  readonly onHeight: (height: number) => void;
  readonly onDragStart: () => void;
  readonly onDragMove: (translation: number) => void;
  readonly onDragEnd: (translation: number, cancelled: boolean) => void;
  readonly onStep: (direction: "up" | "down") => void;
  readonly onForget: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { lifted, offset, entry, onForget } = props;
  const kind = KINDS[entry.kind];
  const title = isMicrophoneDevice(entry) ? entry.name : m(kind.row);
  const { width: windowWidth } = useWindowDimensions();
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: lifted
          ? offset
          : withTiming(offset, { duration: 160, reduceMotion: ReduceMotion.System }),
      },
    ],
    zIndex: lifted ? 1 : 0,
  }));
  const row = (
    // Opaque so the swipe actions stay hidden until the row slides over them.
    <View className="flex-row items-center bg-grouped-card">
      <View
        accessible
        accessibilityLabel={gt`${{ title }}, ${{ kind: m(kind.label) }}, ${{ position: props.position }} of ${{ count: props.count }}`}
        accessibilityHint={isMicrophoneDevice(entry) ? undefined : m(kind.rowDescription)}
        accessibilityActions={
          onForget
            ? [{ name: "forget", label: gt({ context: "verb, forget a microphone" })`Forget` }]
            : undefined
        }
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "forget") onForget?.();
        }}
        className="min-w-0 flex-1"
      >
        <ListRowLayout
          icon={kind.icon}
          label={title}
          description={isMicrophoneDevice(entry) ? m(kind.label) : m(kind.rowDescription)}
        />
      </View>
      {props.reorderable ? (
        <SettingsDragHandle
          title={title}
          canMoveUp={props.position > 1}
          canMoveDown={props.position < props.count}
          onStart={props.onDragStart}
          onMove={props.onDragMove}
          onEnd={props.onDragEnd}
          onStep={props.onStep}
        />
      ) : null}
    </View>
  );
  return (
    <Reanimated.View
      style={style}
      onLayout={(event) => props.onHeight(event.nativeEvent.layout.height)}
      className={lifted ? "bg-grouped-card shadow-md" : undefined}
    >
      {props.position > 1 && !lifted ? <ListRowSeparator hasLeading /> : null}
      {onForget ? (
        <ThreadSwipeable
          backgroundColor="transparent"
          fullSwipeAction="primary"
          fullSwipeWidth={windowWidth - 40}
          onDelete={onForget}
          primaryAction={{
            accessibilityLabel: gt`Forget ${{ title }}`,
            tone: "danger",
            icon: "trash",
            label: gt({ context: "verb, forget a microphone" })`Forget`,
            onPress: onForget,
          }}
          secondaryAction={null}
          threadKey={`microphone:${microphoneEntryKey(entry)}`}
          threadTitle={title}
        >
          {() => row}
        </ThreadSwipeable>
      ) : (
        row
      )}
    </Reanimated.View>
  );
}
