import { useEnvironmentProvidersIgnoringCheckedAt } from "../../state/environments";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { speechLanguageLabel } from "@supaterm/client-runtime/speech-model-search";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { foldSearchText } from "@supaterm/shared/path";
import {
  cancelEnvironmentSpeechModelDownload,
  downloadEnvironmentSpeechModel,
  getEnvironmentSpeechModels,
  getEnvironmentSpeechStatus,
  linkEnvironmentSpeechModels,
  removeEnvironmentSpeechModel,
  selectEnvironmentSpeechModel,
  speechModelDownloadErrorDetail,
  unloadEnvironmentSpeechModel,
  updateEnvironmentSpeechAcceleration,
  updateEnvironmentSpeechModelUnloadTimeout,
} from "@supaterm/client-runtime/voice-input";
import type { PreparedConnection } from "@supaterm/client-runtime/connection";
import { CLOUD_SPEECH_ICONS } from "@supaterm/client-runtime/provider-clients";
import { AuthFilesystemReadScope, AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { isManagedSettingPath } from "@supaterm/contracts/managedPolicy";
import type { VoiceMicrophoneWarmth, VoiceShortcutMode } from "@supaterm/contracts/settings";
import {
  CLOUD_SPEECH_LABELS,
  CloudSpeechProvider,
  DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
  type EnvironmentSpeechModel,
  type EnvironmentSpeechStatus,
  type SpeechAcceleration,
  type SpeechBenchmarkTier,
  type SpeechCustomWords,
  type SpeechModelUnloadTimeout,
} from "@supaterm/contracts/speech";
import { createModelSelection, pickModelSelection } from "@supaterm/shared/model";
import { resolveSpeechPostProcessingModelSelection } from "@supaterm/shared/serverSettings";
import {
  cloudSpeechLanguages,
  recommendSpeechModels,
  speechModelDownloadPercent,
  type SpeechRecommendationRole,
} from "@supaterm/shared/speech";
import {
  ArrowDownUpIcon,
  CheckIcon,
  DownloadIcon,
  LanguagesIcon,
  KeyRoundIcon,
  LaptopIcon,
  MonitorIcon,
  MicOffIcon,
  MicIcon,
  PlusIcon,
  RefreshCwIcon,
  StarIcon,
  Trash2Icon,
  UnlinkIcon,
  XIcon,
} from "@supaterm/icons";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { msg, T, useGT, useLocale, useMessages, Var, plural, part, type Msg } from "gt-react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { supportsAppleSpeechLocale, useAppleSpeechLocales } from "../../speech/appleSpeech";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import {
  listAudioInputs,
  updateMicrophoneOrder,
  type BrowserMicrophone,
} from "../../speech/browserMicrophones";
import {
  microphoneOrder,
  recordingMicrophoneId,
  rememberMicrophones,
} from "../../speech/microphoneOrder";
import { preferredSpeechLanguages } from "../../speech/preferredSpeechLanguages";
import {
  chooseAudioDestination,
  chooseTranscriptCleanup,
  useCleanupGrant,
} from "../../speech/voiceConsent";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { microphoneWarmth } from "../../speech/warmMicrophone";
import {
  getTextGenerationModelOptionsByInstance,
  resolveAppModelSelectionState,
} from "../../modelSelection";
import { textGenerationTargets } from "../../textGenerators";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import {
  useEnvironmentSpeechInput,
  useSpeechActivity,
  APPLE_SPEECH_LABEL,
  useVoiceTranscriptionDestination,
} from "../../speech/useEnvironmentSpeechInput";
import { ComposerSpeechRecordingPill } from "../chat/ComposerSpeechButton";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { ProviderPackageIcon } from "../chat/ProviderPackageIcon";
import { TraitsPicker } from "../chat/TraitsPicker";
import { VoiceInputSetup } from "../chat/VoiceInputSetup";
import { Badge } from "../ui/badge";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { Input } from "../ui/input";
import { SearchField } from "../ui/search-field";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSearchInput,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { SettingsSwitch } from "./SettingsSwitch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { MicrophoneOrderList } from "./MicrophoneOrderList";
import { MicrophoneTest } from "./MicrophoneTest";
import { CloudVoiceConfiguration } from "./CloudVoiceConfiguration";
import {
  ModelBenchmarks,
  orderSpeechLanguages,
  useSpeechModelSizeFormatter,
} from "./SpeechModelComparison";
import { SpeechLanguageSelect } from "./SpeechLanguageSelect";
import { filterSpeechModels, type SpeechModelSort } from "./speechModelBrowser";
import { AdvancedSettings } from "./AdvancedSettings";
import {
  SettingsInertControl,
  SettingsPageContainer,
  SettingsRow,
  SettingsSearchTarget,
  SettingsSection,
  useSettingsControlLock,
} from "./settingsLayout";
import { useSearchableSetting, useSettingsSubsection } from "./settingsSearch";
import { useOptionalSettingsScope, useSettingsScope } from "./SettingsScopeContext";
import { separateModelSeed, useScopedModelDisabledReason } from "./useScopedModelAvailability";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const OFF = "off";
const UNSET = "unset";
const DEVICE = "device";
function CloudSpeechLogo({ provider }: { provider: CloudSpeechProvider }) {
  return (
    <ProviderPackageIcon
      icon={CLOUD_SPEECH_ICONS[provider]}
      aria-hidden
      className="size-4 shrink-0"
    />
  );
}
const MICROPHONE_WARMTHS: Record<VoiceMicrophoneWarmth, string | Msg> = {
  off: msg({ context: "keep the microphone warm: never" })`Off`,
  "after-dictation": msg({
    context: "keep the microphone warm: for 90 seconds after each dictation",
  })`For 90 seconds after dictating`,
  always: msg({ context: "keep the microphone warm: whenever dictation is available" })`Always`,
};
const SHORTCUT_MODES: Record<VoiceShortcutMode, string | Msg> = {
  auto: msg({
    context: "dictation shortcut mode: tap toggles, holding records while held",
  })`Tap or hold`,
  hold: msg({ context: "dictation shortcut mode: record while the key is held" })`Hold to talk`,
  toggle: msg({ context: "dictation shortcut mode: tap to start and stop" })`Tap to toggle`,
};
const UNLOAD_LABELS: Record<SpeechModelUnloadTimeout, string | Msg> = {
  never: msg({ context: "unload the speech model" })`Never`,
  immediately: msg("Immediately"),
  min_2: msg("After 2 minutes"),
  min_5: msg("After 5 minutes"),
  min_10: msg("After 10 minutes"),
  min_15: msg("After 15 minutes"),
  hour_1: msg("After 1 hour"),
};
const normalizeTerm = (value: string) => value.replace(/\s+/g, " ").trim().normalize("NFC");
const spellingsOf = (words: SpeechCustomWords) =>
  new Set(
    words.flatMap(({ term, aliases }) =>
      [term, ...aliases].map((spelling) => spelling.toLocaleLowerCase()),
    ),
  );

type ModelCardProps = {
  readonly model: EnvironmentSpeechModel;
  readonly comparisonLanguages: readonly string[];
  readonly recommendation: SpeechRecommendationRole | undefined;
  readonly benchmarkTier: SpeechBenchmarkTier | undefined;
  readonly busy: boolean;
  readonly canCancel: boolean;
  readonly onDownload: () => void;
  readonly onSelect: () => void;
  readonly onCancel: () => void;
  readonly onDelete: () => void;
  readonly testControls?: ReactNode;
  /** Keeps the controls under the text, so a live test never squeezes the model's details. */
  readonly stacked?: boolean;
  readonly children?: ReactNode;
};

function ModelCard(props: ModelCardProps) {
  const formatSize = useSpeechModelSizeFormatter();
  const gt = useGT();
  const locale = useLocale();
  const { model } = props;
  const downloading = model.state === "downloading" || model.state === "verifying";
  const percent = speechModelDownloadPercent(model.downloaded ?? 0, model.size);
  return (
    <div className="@container/model px-3 py-3">
      <div
        className={cn(
          "flex flex-col gap-2.5",
          !props.stacked &&
            "@min-[28rem]/model:flex-row @min-[28rem]/model:items-start @min-[28rem]/model:gap-4",
        )}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-medium leading-5">{model.name}</span>
            {props.recommendation ? (
              <SharedTooltipTrigger
                render={<Badge variant="outline" />}
                label={
                  props.recommendation === "recommended"
                    ? gt`Balanced accuracy and speed for your selected languages on Handy’s reference benchmarks.`
                    : props.recommendation === "faster"
                      ? gt`Quicker than Recommended on this reference tier, with useful accuracy.`
                      : gt`Higher accuracy with a longer reference processing budget for your selected languages.`
                }
              >
                <StarIcon className="mr-1 size-3" />
                {props.recommendation === "recommended"
                  ? gt`Recommended`
                  : props.recommendation === "faster"
                    ? gt({ context: "speech model badge, quicker than Recommended" })`Faster`
                    : gt`More accurate`}
              </SharedTooltipTrigger>
            ) : null}
          </div>
          {model.linkedFrom ? (
            <p className="mt-0.5 break-all text-2xs text-muted-foreground">
              <T>
                Using your file at <Var>{model.linkedFrom}</Var>
              </T>
            </p>
          ) : null}
          <ModelBenchmarks
            model={model}
            languages={props.comparisonLanguages}
            tier={props.benchmarkTier}
            facts={[
              ...(model.languages.length > 1
                ? [
                    gt`${plural(
                      { count: model.languages.length },
                      {
                        one: part`${{ count: model.languages.length }} language`,
                        other: part`${{ count: model.languages.length }} languages`,
                      },
                    )}`,
                  ]
                : model.benchmark
                  ? []
                  : [speechLanguageLabel(model.languages[0] ?? "", locale)]),
              formatSize(model.size),
            ]}
          />
          {downloading ? (
            <div className="mt-2">
              <div
                role="progressbar"
                aria-label={gt`${{ name: model.name }} download progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="h-1 overflow-hidden rounded-full bg-muted forced-colors:border"
              >
                <div
                  className="h-full bg-primary transition-[width] duration-200 forced-colors:bg-[Highlight]"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <p className="mt-1 text-2xs text-muted-foreground">
                {model.state === "verifying"
                  ? gt`Verifying download…`
                  : gt`${{ percent }}% downloaded`}
              </p>
            </div>
          ) : null}
        </div>
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">
          {props.testControls}
          {downloading ? (
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={gt`Cancel ${{ name: model.name }} download`}
              disabled={!props.canCancel}
              onClick={props.onCancel}
            >
              <XIcon className="size-3.5" />
            </Button>
          ) : model.state === "downloadable" ? (
            <Button
              size="sm"
              variant={props.recommendation === "recommended" ? "default" : "ghost-muted"}
              disabled={props.busy}
              onClick={props.onDownload}
            >
              <DownloadIcon />
              <T>Download</T>
            </Button>
          ) : model.active ? (
            <Button size="sm" variant="secondary" disabled>
              <CheckIcon />
              <T>Selected</T>
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={props.busy} onClick={props.onSelect}>
              <T>Use model</T>
            </Button>
          )}
          {model.state === "installed" ? (
            <Button
              size="icon-sm"
              variant="outline"
              disabled={props.busy}
              aria-label={
                model.linkedFrom
                  ? gt`Stop using your ${{ name: model.name }} file; the file stays on disk`
                  : gt`Delete ${{ name: model.name }}`
              }
              onClick={props.onDelete}
            >
              {model.linkedFrom ? <UnlinkIcon /> : <Trash2Icon />}
            </Button>
          ) : null}
        </div>
      </div>
      {props.children}
    </div>
  );
}

function DictionaryEditor(props: {
  readonly label: string;
  readonly words: SpeechCustomWords;
  readonly disabled?: boolean;
  readonly onChange: (words: SpeechCustomWords) => void;
}) {
  const gt = useGT();
  const { words, label, disabled = false, onChange } = props;
  const [termDraft, setTermDraft] = useState("");
  const termInputRef = useRef<HTMLTextAreaElement>(null);
  const [aliasDraft, setAliasDraft] = useState<{ term: string; value: string } | null>(null);
  const spellings = spellingsOf(words);
  const seen = new Set(spellings);
  const newTerms = termDraft
    .split(/[,\n]/)
    .map(normalizeTerm)
    .filter((term) => {
      const key = term.toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const canAddTerm =
    !disabled &&
    newTerms.length > 0 &&
    newTerms.every((term) => term.length <= 50) &&
    words.length + newTerms.length <= 100;
  const addTerm = () => {
    if (!canAddTerm) return;
    onChange([...words, ...newTerms.map((term) => ({ term, aliases: [] }))]);
    setTermDraft("");
    termInputRef.current?.focus();
  };
  const addAlias = () => {
    if (!aliasDraft) return;
    const value = normalizeTerm(aliasDraft.value);
    if (!value || value.length > 50 || spellings.has(value.toLocaleLowerCase())) return;
    onChange(
      words.map((entry) =>
        entry.term === aliasDraft.term && entry.aliases.length < 8
          ? { term: entry.term, aliases: [...entry.aliases, value] }
          : entry,
      ),
    );
    setAliasDraft(null);
  };
  return (
    <>
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 [&_textarea]:min-h-0 [&_textarea]:resize-none [&_textarea]:placeholder-shown:whitespace-nowrap">
          <Textarea
            ref={termInputRef}
            value={termDraft}
            rows={1}
            maxLength={5_100}
            disabled={disabled}
            placeholder={gt`e.g. Ada, Lin`}
            aria-label={gt`Add a word or phrase to the ${{ label }}`}
            onChange={(event) => setTermDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key !== "Enter" || event.shiftKey) return;
              event.preventDefault();
              addTerm();
            }}
          />
        </div>
        <Button type="button" variant="outline" disabled={!canAddTerm} onClick={addTerm}>
          <PlusIcon />
          <T>Add</T>
        </Button>
      </div>
      {words.length > 0 ? (
        <ul
          aria-label={gt`${{ label }} entries`}
          className="mt-2.5 flex flex-col gap-1.5 @min-[32rem]/settings-row:flex-row @min-[32rem]/settings-row:flex-wrap"
        >
          {words.map(({ term, aliases }) => (
            <li
              key={term}
              className="flex max-w-full flex-wrap items-center gap-1 rounded-md border border-border/60 bg-muted/30 py-0.5 ps-2 pe-0.5 text-xs @min-[24rem]/settings-row:flex-nowrap"
            >
              <span className="min-w-0 flex-1 wrap-anywhere @min-[24rem]/settings-row:flex-initial">
                <bdi className="font-medium" dir={textDirection(term)}>
                  {term}
                </bdi>
                {aliases.length > 0 ? (
                  <span className="text-muted-foreground">
                    {" "}
                    ←{" "}
                    {aliases.map((alias, index) => (
                      <Fragment key={alias}>
                        {index > 0 ? ", " : null}
                        <bdi dir={textDirection(alias)}>{alias}</bdi>
                      </Fragment>
                    ))}
                  </span>
                ) : null}
              </span>
              {aliasDraft?.term === term ? (
                <Input
                  autoFocus
                  value={aliasDraft.value}
                  maxLength={50}
                  aria-label={gt`Alias for ${{ term }}`}
                  placeholder={gt`Misspelling`}
                  className="ms-auto order-last w-full shrink-0 @min-[24rem]/settings-row:order-none @min-[24rem]/settings-row:w-32"
                  onChange={(event) => setAliasDraft({ term, value: event.target.value })}
                  onBlur={() => setAliasDraft(null)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      // Unmounting the focused input lets the dialog move focus to a control whose
                      // tooltip would swallow the next Esc; the surface keeps Esc closing Settings.
                      event.currentTarget.closest<HTMLElement>("[data-app-modal]")?.focus();
                      setAliasDraft(null);
                    }
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    addAlias();
                  }}
                />
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost-muted"
                  className="ms-auto"
                  disabled={disabled || aliases.length >= 8}
                  aria-label={gt`Add an alias for ${{ term }}`}
                  onClick={() => setAliasDraft({ term, value: "" })}
                >
                  <T>Alias</T>
                </Button>
              )}
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                disabled={disabled}
                aria-label={gt`Remove ${{ term }}`}
                onClick={() => onChange(words.filter((entry) => entry.term !== term))}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** Device-saved editor content, locked with the reason its row shows while a project is selected. */
function DeviceEditorLock({ children }: { children: ReactNode }) {
  const { reason } = useSettingsControlLock({ devicePreference: true });
  return (
    <SettingsInertControl reason={reason} className="block w-full">
      {children}
    </SettingsInertControl>
  );
}

/** Vocabulary stored on the environment with the project, read by everyone who dictates there. */
function ProjectDictionaryRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const scope = useOptionalSettingsScope();
  const words = useScopedSettings((settings) => settings.speechProjectCustomWords);
  const updateScopedSettings = useUpdateScopedSettings();
  if (scope === null) return null;
  const isProjectScope = scope.scope.kind === "project" || scope.scope.kind === "checkout";
  return (
    <SettingsRow
      serverScoped
      settingKeys={["speechProjectCustomWords"]}
      {...setting("speech-project-dictionary")}
      title={isProjectScope ? gt`Project dictionary` : gt`Shared dictionary`}
    >
      <div className="mt-3 pb-2">
        <DictionaryEditor
          label={isProjectScope ? gt`project dictionary` : gt`shared dictionary`}
          words={words}
          disabled={scope.connectedEnvironments.length === 0}
          onChange={(next) => updateScopedSettings({ speechProjectCustomWords: next })}
        />
      </div>
    </SettingsRow>
  );
}

/** Cleanup runs on the draft's environment, so its model is an environment setting there. */
function CleanupModelRow() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const {
    environment,
    connectedEnvironments,
    configPending,
    targets: scopeTargets,
    target,
  } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const providers =
    (environment?.serverConfig
      ? providersByEnvironment.get(environment.environmentId)
      : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const targets = textGenerationTargets({
    environmentId: environment?.environmentId ?? null,
    settings,
    providers: providers.filter((provider) => provider.supportsTextGeneration !== false),
    projectId: null,
    selections: [
      settings.speechPostProcessingModelSelection,
      settings.textGenerationModelSelection,
    ],
  });
  const textGenerationProviders = targets.providers;
  const instanceEntries = targets.entries;
  const hasProvider = instanceEntries.some((entry) => entry.enabled && entry.isAvailable);
  const dedicated = settings.speechPostProcessingModelSelection !== null;
  const selection = resolveAppModelSelectionState(
    {
      ...settings,
      textGenerationModelSelection: resolveSpeechPostProcessingModelSelection(
        settings,
        textGenerationProviders,
      ),
    },
    textGenerationProviders,
  );
  const modelOptionsByInstance = getTextGenerationModelOptionsByInstance(
    settings,
    textGenerationProviders,
    selection.instanceId,
    selection.model,
  );
  const instanceEntry = instanceEntries.find((entry) => entry.instanceId === selection.instanceId);
  const modelDisabledReason = useScopedModelDisabledReason(
    "speechPostProcessingModelSelection",
    settings,
    instanceEntries,
  );
  const setModel = (next: ReturnType<typeof createModelSelection>) => {
    const reason = modelDisabledReason(next.instanceId, next.model);
    if (reason) {
      toastManager.add({
        type: "error",
        title: gt`Cleanup model not saved`,
        description: reason,
      });
      return;
    }
    updateSettings({ speechPostProcessingModelSelection: next });
  };
  return (
    <SettingsRow
      serverScoped
      settingKeys={["speechPostProcessingModelSelection"]}
      {...setting("speech-post-processing-model")}
      control={
        connectedEnvironments.length === 0 ? (
          <span className="text-sm text-muted-foreground">
            {configPending ? <T>Loading…</T> : <T>Connect an environment first.</T>}
          </span>
        ) : (
          <div className="flex min-w-0 flex-wrap items-center gap-2 @min-[32rem]/settings-row:justify-end">
            {dedicated && (!hasProvider || !instanceEntry) ? (
              <span className="text-sm text-muted-foreground">
                <T>No text generation providers available.</T>
              </span>
            ) : null}
            {dedicated && hasProvider && instanceEntry ? (
              <>
                <ProviderModelPicker
                  environmentId={environment?.environmentId ?? null}
                  activeInstanceId={selection.instanceId}
                  model={selection.model}
                  lockedProvider={null}
                  instanceEntries={instanceEntries}
                  modelOptionsByInstance={modelOptionsByInstance}
                  settingLabel={gt`Cleanup model`}
                  size="setting"
                  getModelDisabledReason={modelDisabledReason}
                  onInstanceModelChange={(instanceId, model) =>
                    setModel(pickModelSelection(selection, instanceId, model, instanceEntries))
                  }
                />
                <TraitsPicker
                  provider={instanceEntry.driverKind}
                  models={instanceEntry.models}
                  model={selection.model}
                  modelOptions={selection.options ?? []}
                  allowPromptInjectedEffort={false}
                  size="setting"
                  onModelOptionsChange={(options) =>
                    setModel(createModelSelection(selection.instanceId, selection.model, options))
                  }
                />
              </>
            ) : null}
            <SettingsSwitch
              checked={dedicated}
              disabled={!dedicated && !hasProvider}
              onCheckedChange={(checked) =>
                updateSettings({
                  speechPostProcessingModelSelection: checked
                    ? separateModelSeed({
                        key: "speechPostProcessingModelSelection",
                        targets: scopeTargets,
                        source: target,
                        settings,
                        providers: textGenerationProviders,
                        entries: instanceEntries,
                        preferred: selection,
                      })
                    : null,
                })
              }
              aria-label={gt`Use a separate cleanup model`}
            />
          </div>
        )
      }
    />
  );
}

function useVoiceModels(
  prepared: PreparedConnection | null,
  /** The chosen environment, known even while it is disconnected. */
  environmentId: EnvironmentId | null,
) {
  const m = useMessages();
  const gt = useGT();
  const canManage = useEnvironmentScope(prepared?.environmentId ?? null, AuthSettingsWriteScope);
  const [models, setModels] = useState<readonly EnvironmentSpeechModel[]>([]);
  const [status, setStatus] = useState<EnvironmentSpeechStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [requestedDownload, setRequestedDownload] = useState<string | null>(null);
  const [testedModel, setTestedModel] = useState<string | null>(null);
  const [connection, setConnection] = useState(prepared);
  // An open model test may hold a recording, so its catalog outlives the connection.
  const keepsCatalog = testedModel !== null && connection?.environmentId === environmentId;
  if (connection !== prepared && (prepared !== null || !keepsCatalog)) {
    setConnection(prepared);
    setBusy(false);
    setRequestedDownload(null);
    setLoadFailed(false);
    if (!keepsCatalog) {
      setModels([]);
      setStatus(null);
      setTestedModel(null);
    }
  }
  const epoch = useRef(0);
  const refreshRevision = useRef(0);
  const refresh = useStableCallback(
    async (connection: PreparedConnection, mode: "foreground" | "progress") => {
      const current = epoch.current;
      const revision = ++refreshRevision.current;
      try {
        const [nextStatus, nextModels] = await Promise.all([
          runEnvironmentSpeech(getEnvironmentSpeechStatus(connection)),
          runEnvironmentSpeech(getEnvironmentSpeechModels(connection, mode === "foreground")),
        ]);
        if (current !== epoch.current || revision !== refreshRevision.current) return;
        setStatus(nextStatus);
        setModels((previous) => {
          if (mode === "foreground") return nextModels.models;
          const benchmarks = new Map(previous.map((model) => [model.id, model.benchmark]));
          return nextModels.models.map((model) => {
            const benchmark = benchmarks.get(model.id);
            return benchmark ? { ...model, benchmark } : model;
          });
        });
      } catch (error) {
        if (mode === "progress") return;
        if (current !== epoch.current || revision !== refreshRevision.current) return;
        setLoadFailed(true);
        toastManager.add({
          type: "error",
          title: gt`Could not load transcription models`,
          description:
            error instanceof Error
              ? (thrownErrorMessage(error, m) ?? error.message)
              : String(error),
        });
      }
    },
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- loads the environment's model catalog when its connection becomes available
  useEffect(() => {
    epoch.current += 1;
    if (prepared) void refresh(prepared, "foreground");
    return () => {
      epoch.current += 1;
    };
  }, [prepared, refresh]);
  const downloading =
    requestedDownload !== null ||
    models.some((model) => model.state === "downloading" || model.state === "verifying");
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- polls progress while a local request or the environment reports an active download
  useEffect(() => {
    if (!prepared || !downloading) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      await refresh(prepared, "progress");
      if (!cancelled) timer = window.setTimeout(() => void poll(), 1_000);
    };
    void poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [downloading, prepared, refresh]);

  const run = async (label: string, work: () => Promise<unknown>, downloadId?: string) => {
    if (!prepared || !canManage) return;
    const current = epoch.current;
    if (downloadId) setRequestedDownload(downloadId);
    else setBusy(true);
    try {
      await work();
    } catch (error) {
      if (current === epoch.current)
        toastManager.add({
          type: "error",
          title: label,
          description:
            error instanceof Error
              ? (thrownErrorMessage(error, m) ?? error.message)
              : String(error),
          ...(speechModelDownloadErrorDetail(error) !== undefined
            ? { data: { fullDescription: true } }
            : {}),
        });
    }
    if (current === epoch.current) {
      if (downloadId) setRequestedDownload(null);
      else setBusy(false);
      await refresh(prepared, "foreground");
    }
  };
  return {
    /** The connection the catalog came from; an open model test keeps it while disconnected. */
    connection,
    testedModel,
    setTestedModel,
    models,
    status,
    loading: prepared !== null && status === null && !loadFailed,
    run,
    controlsDisabled: busy || downloading || !canManage,
    canCancel: canManage && !busy,
    requestedDownload,
  };
}

type VoiceModels = ReturnType<typeof useVoiceModels>;

function SpeechModelMemoryRow({
  prepared,
  catalog: { controlsDisabled, run, status },
}: {
  prepared: PreparedConnection;
  catalog: VoiceModels;
}) {
  const gt = useGT();
  const [loadState, setLoadState] = useState<
    Extract<EnvironmentSpeechStatus, { supported: true }>["modelLoadState"] | null
  >();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- model memory changes on the environment while Advanced is open
  useEffect(() => {
    if (controlsDisabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    const poll = async () => {
      const next = await runEnvironmentSpeech(getEnvironmentSpeechStatus(prepared), {
        signal,
      }).catch(() => null);
      if (signal.aborted) return;
      setLoadState(next?.supported ? (next.modelLoadState ?? null) : null);
      timer = window.setTimeout(() => void poll(), 1_000);
    };
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [controlsDisabled, prepared]);
  const shownState = controlsDisabled
    ? status?.supported
      ? (status.modelLoadState ?? null)
      : null
    : loadState;

  return (
    <SettingsRow
      title={gt`Model memory`}
      control={
        <div aria-live="polite">
          {shownState === "loaded" ? (
            <Button
              variant="outline"
              size="sm"
              disabled={controlsDisabled}
              onClick={() => {
                setLoadState(undefined);
                void run(gt`Could not unload the model`, () =>
                  runEnvironmentSpeech(unloadEnvironmentSpeechModel(prepared)),
                );
              }}
            >
              <T>Unload now</T>
            </Button>
          ) : (
            <span className="text-sm text-muted-foreground">
              {shownState === "busy"
                ? gt({ context: "speech engine state" })`Busy`
                : shownState === "unloaded"
                  ? gt({ context: "speech model memory state" })`Not loaded`
                  : shownState === null
                    ? gt({ context: "speech model memory state" })`Unknown`
                    : gt({ context: "speech model memory state" })`Checking…`}
            </span>
          )}
        </div>
      }
    />
  );
}

function AdvancedSpeechSettings({
  prepared,
  catalog,
}: {
  prepared: PreparedConnection;
  catalog: VoiceModels;
}) {
  const messages = useMessages();
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useClientSettings();
  const { run, controlsDisabled, status } = catalog;
  if (!status?.supported) return null;
  const supported = status;
  return (
    <AdvancedSettings targetIds={[setting("speech-streaming").id, setting("speech-hardware").id]}>
      {supported.supportsStreaming ? (
        <SettingsRow
          {...setting("speech-streaming")}
          control={
            <SettingsSwitch
              aria-label={gt`Transcribe while recording`}
              checked={settings.speechStreaming}
              onCheckedChange={(checked) => void updateClientSettings({ speechStreaming: checked })}
            />
          }
        />
      ) : null}
      <SettingsRow
        {...setting("speech-hardware")}
        title={gt`Hardware`}
        control={
          <Select
            value={supported.acceleration}
            disabled={controlsDisabled}
            onValueChange={(value) => {
              if (value)
                void run(gt`Could not change transcription hardware`, () =>
                  runEnvironmentSpeech(
                    updateEnvironmentSpeechAcceleration(prepared, value as SpeechAcceleration),
                  ),
                );
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Transcription hardware`} className="max-w-72">
              <SelectValue>
                {supported.acceleration === "auto"
                  ? gt`Auto`
                  : supported.acceleration === "cpu"
                    ? gt`CPU`
                    : (supported.gpuDevices.find(
                        (device) => `gpu:${device.id}` === supported.acceleration,
                      )?.name ?? gt`Selected GPU`)}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="auto">
                <T>Auto</T>
              </SelectItem>
              <SelectItem value="cpu">
                <T>CPU</T>
              </SelectItem>
              {supported.gpuDevices.map((device) => (
                <SelectItem key={device.id} value={`gpu:${device.id}`}>
                  {device.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title={gt`Unload model when idle`}
        control={
          <Select
            value={supported.modelUnloadTimeout}
            disabled={controlsDisabled}
            onValueChange={(value) => {
              if (value)
                void run(gt`Could not change when the model unloads`, () =>
                  runEnvironmentSpeech(
                    updateEnvironmentSpeechModelUnloadTimeout(
                      prepared,
                      value as SpeechModelUnloadTimeout,
                    ),
                  ),
                );
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Unload model`} className="max-w-72">
              <SelectValue>{messages(UNLOAD_LABELS[supported.modelUnloadTimeout])}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {(Object.keys(UNLOAD_LABELS) as SpeechModelUnloadTimeout[]).map((timeout) => (
                <SelectItem key={timeout} value={timeout}>
                  {messages(UNLOAD_LABELS[timeout])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      {supported.modelLoadState !== undefined && (
        <SpeechModelMemoryRow prepared={prepared} catalog={catalog} />
      )}
    </AdvancedSettings>
  );
}

function SpeechModelBrowser(props: {
  prepared: PreparedConnection;
  catalog: VoiceModels;
  testEnvironmentId: EnvironmentId;
  projectId: ProjectId | null;
  projectName: string | null;
}) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const locale = useLocale();
  const {
    prepared,
    catalog: {
      status,
      models,
      run,
      controlsDisabled,
      canCancel,
      requestedDownload,
      testedModel,
      setTestedModel,
    },
  } = props;
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SpeechModelSort>("recommended");
  const [downloadedOnly, setDownloadedOnly] = useState(false);
  const [existingPath, setExistingPath] = useState("");
  const canReadFiles = useEnvironmentScope(prepared.environmentId, AuthFilesystemReadScope);
  const [languageSearch, setLanguageSearch] = useState("");
  const [selection, setSelection] = useState<string[] | null>(null);
  const [preferred] = useState(preferredSpeechLanguages);
  const supportedLanguages = [...new Set(models.flatMap((model) => model.languages))];
  const defaultLanguage = preferred.find((code) => supportedLanguages.includes(code));
  const selectedLanguages = selection ?? (defaultLanguage ? [defaultLanguage] : []);
  const languages = orderSpeechLanguages(supportedLanguages, preferred, locale);
  const needle = foldSearchText(languageSearch.trim());
  const visibleLanguages = languages.filter(
    (code) =>
      !needle ||
      code.toLowerCase().includes(needle) ||
      foldSearchText(speechLanguageLabel(code, locale)).includes(needle),
  );
  const accuracyLanguage = selectedLanguages[0] ?? "en";
  const sortLabels: Record<SpeechModelSort, string> = {
    recommended: gt`Recommended`,
    size: gt`Smallest`,
    accuracy: gt`Most accurate`,
    speed: gt`Fastest`,
  };
  const languagesLabel =
    selectedLanguages.length === 0
      ? gt`All languages`
      : selectedLanguages.map((code) => speechLanguageLabel(code, locale)).join(", ");
  const benchmarkTier = status?.supported ? status.benchmarkTier : undefined;
  const recommendations = recommendSpeechModels(models, selectedLanguages, benchmarkTier);
  const sortedModels = filterSpeechModels(
    models,
    {
      search,
      locale,
      languages: selectedLanguages,
      downloadedOnly,
      sort,
      accuracyLanguage,
      benchmarkTier,
    },
    recommendations,
  );
  const activeModel = models.find((model) => model.active);
  const renderedModels =
    activeModel && !sortedModels.includes(activeModel)
      ? [activeModel, ...sortedModels]
      : sortedModels;

  if (!status) return null;
  if (!status.supported)
    return (
      <SettingsRow
        {...setting("speech-models")}
        title={gt`Models`}
        description={gt`This environment can’t transcribe audio: ${{ reason: status.reason }}.`}
      />
    );
  return (
    <SettingsRow
      {...setting("speech-models")}
      title={gt`Models`}
      className="@container/voice-models"
    >
      <div className="mt-3 flex min-w-0 gap-2">
        <SearchField
          className="min-w-0 flex-1 **:[input]:h-9 sm:**:[input]:h-8"
          label={gt`Search transcription models`}
          placeholder={gt`Search models`}
          value={search}
          onValueChange={setSearch}
        />
        <MenuPrimitive.FilterProvider filter={null}>
          <Menu onOpenChange={(open) => (open ? undefined : setLanguageSearch(""))}>
            <MenuTrigger
              render={<Button variant="outline" className="max-w-56" />}
              aria-label={gt`Filter by language: ${{ languagesLabel }}`}
            >
              <LanguagesIcon />
              <span className="hidden truncate @min-[34rem]/voice-models:inline">
                {languagesLabel}
              </span>
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuSearchInput
                autoFocus
                render={<MenuPrimitive.Input />}
                aria-label={gt({ context: "spoken languages" })`Search languages`}
                placeholder={gt({ context: "spoken languages" })`Search languages`}
                value={languageSearch}
                onChange={(e) => setLanguageSearch(e.target.value)}
              />
              <MenuPrimitive.List>
                <div
                  role="group"
                  aria-label={gt`Browse models by language`}
                  className="max-h-72 overflow-y-auto"
                >
                  {needle ? null : (
                    <MenuCheckboxItem
                      checked={selectedLanguages.length === 0}
                      onCheckedChange={() => setSelection([])}
                    >
                      <T>All languages</T>
                    </MenuCheckboxItem>
                  )}
                  {visibleLanguages.map((code) => (
                    <MenuCheckboxItem
                      key={code}
                      checked={selectedLanguages.includes(code)}
                      onCheckedChange={() =>
                        setSelection(
                          selectedLanguages.includes(code)
                            ? selectedLanguages.filter((language) => language !== code)
                            : [...selectedLanguages, code],
                        )
                      }
                    >
                      {speechLanguageLabel(code, locale)}
                    </MenuCheckboxItem>
                  ))}
                  {visibleLanguages.length === 0 && (
                    <p className="px-2 py-1.5 text-sm text-muted-foreground">
                      <T>No languages match.</T>
                    </p>
                  )}
                </div>
              </MenuPrimitive.List>
            </MenuPopup>
          </Menu>
        </MenuPrimitive.FilterProvider>
        <Menu>
          <MenuTrigger
            render={<Button variant="outline" />}
            aria-label={
              downloadedOnly
                ? gt`Sort and filter models: ${{ sort: sortLabels[sort] }}, downloaded only`
                : gt`Sort and filter models: ${{ sort: sortLabels[sort] }}`
            }
          >
            <ArrowDownUpIcon />
            <span className="hidden @min-[34rem]/voice-models:inline">{sortLabels[sort]}</span>
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuGroup>
              <MenuGroupLabel>
                <T>Sort by</T>
              </MenuGroupLabel>
              <MenuRadioGroup
                value={sort}
                onValueChange={(value) => setSort(value as SpeechModelSort)}
              >
                {(Object.keys(sortLabels) as SpeechModelSort[]).map((value) => (
                  <MenuRadioItem key={value} value={value} closeOnClick>
                    <span className="flex items-center justify-between gap-3">
                      {value === "accuracy"
                        ? gt`Most accurate in ${{ language: speechLanguageLabel(accuracyLanguage, locale) }}`
                        : sortLabels[value]}
                      <MenuRadioItemIndicator />
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
            <MenuSeparator />
            <MenuCheckboxItem checked={downloadedOnly} onCheckedChange={setDownloadedOnly}>
              <T>Downloaded only</T>
            </MenuCheckboxItem>
          </MenuPopup>
        </Menu>
      </div>
      <div
        className="mt-2 mb-2 max-h-96 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border/60 dark:divide-white/8 dark:border-white/10"
        role="region"
        aria-label={gt`Transcription models`}
        tabIndex={0}
      >
        {sortedModels.length === 0 && (
          <p className="px-3 py-3 text-sm text-muted-foreground">
            <T>No models match.</T>
          </p>
        )}
        {renderedModels.map((model) => {
          const card: ModelCardProps = {
            model:
              model.id === requestedDownload && model.state === "downloadable"
                ? { ...model, state: "downloading" }
                : model,
            busy: controlsDisabled,
            canCancel,
            comparisonLanguages: selectedLanguages,
            recommendation: recommendations.get(model.id),
            benchmarkTier: status.benchmarkTier,
            onDownload: () =>
              void run(
                gt`Could not download the model`,
                () => runEnvironmentSpeech(downloadEnvironmentSpeechModel(prepared, model.id)),
                model.id,
              ),
            onSelect: () =>
              void run(gt`Could not select the model`, () =>
                runEnvironmentSpeech(selectEnvironmentSpeechModel(prepared, model.id)),
              ),
            onCancel: () =>
              void run(gt`Could not cancel the download`, () =>
                runEnvironmentSpeech(cancelEnvironmentSpeechModelDownload(prepared, model.id)),
              ),
            onDelete: () =>
              void run(gt`Could not delete the model`, () =>
                runEnvironmentSpeech(removeEnvironmentSpeechModel(prepared, model.id)),
              ),
          };
          return model.active ? (
            <TranscriptionTest
              key={model.id}
              card={card}
              hidden={!sortedModels.includes(model)}
              open={testedModel === model.id}
              onOpenChange={(open) => setTestedModel(open ? model.id : null)}
              environmentId={props.testEnvironmentId}
              projectId={props.projectId}
              projectName={props.projectName}
            />
          ) : (
            <ModelCard key={model.id} {...card} />
          );
        })}
      </div>
      {status.supportsModelLinking && canReadFiles ? (
        <form
          className="mb-2 flex flex-col items-start gap-2 @min-[28rem]/voice-models:flex-row @min-[28rem]/voice-models:items-center"
          onSubmit={(event) => {
            event.preventDefault();
            void run(gt`Could not use a model from that path`, async () => {
              await runEnvironmentSpeech(linkEnvironmentSpeechModels(prepared, existingPath));
              setExistingPath("");
            });
          }}
        >
          <div className="w-full min-w-0 flex-1">
            <Input
              size="compact"
              aria-label={gt`Path to a model file or folder already on this environment`}
              placeholder={gt`Model file or folder path`}
              dir="ltr"
              value={existingPath}
              onChange={(e) => setExistingPath(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={controlsDisabled || !existingPath.trim()}
          >
            <T>Use existing</T>
          </Button>
        </form>
      ) : null}
    </SettingsRow>
  );
}

function TranscriptionTest(props: {
  readonly card: ModelCardProps;
  readonly hidden: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projectName: string | null;
}) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const [transcript, setTranscript] = useState<string | null>(null);
  const draft = transcript ?? "";
  const draftRef = useRef(draft);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed draft to the asynchronous transcription controller
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const speech = useEnvironmentSpeechInput({
    environmentId: props.environmentId,
    projectId: props.projectId,
    projectName: props.projectName,
    // Not the environment: the settings scope moves off it while it is disconnected.
    ownerKey: "transcription-test",
    cleanup: false,
    readDraft: () => ({
      text: draftRef.current,
      selection: { start: draftRef.current.length, end: draftRef.current.length },
    }),
    commitDraft: (text) => setTranscript(text),
  });
  const activity = useSpeechActivity(speech.activity);
  const preview =
    speech.state.phase === "recording" || speech.state.phase === "transcribing"
      ? activity.preview
      : null;
  const transcriptVisible = props.open && (preview !== null || transcript !== null);
  return (
    <SettingsSearchTarget {...setting("transcription-test")} hidden={props.hidden}>
      <ModelCard
        {...props.card}
        stacked={transcriptVisible}
        testControls={
          <div className="order-last flex min-w-0 max-w-full basis-full items-center gap-1 @min-[28rem]/model:order-none @min-[28rem]/model:basis-auto">
            <ComposerSpeechRecordingPill
              state={speech.state}
              activity={speech.activity}
              recordingStartedAt={speech.recordingStartedAt}
              microphone={speech.microphone}
              onStart={() => void speech.start()}
              onStop={() => void speech.stop()}
              onCancel={() => speech.cancel()}
              onSkipPostProcessing={() => speech.skipPostProcessing()}
            />
            {speech.available && !speech.destinationDisconnected ? (
              speech.state.phase === "idle" ? (
                <Button
                  size="sm"
                  variant="outline"
                  onPointerEnter={speech.prewarm}
                  onFocus={speech.prewarm}
                  onClick={() => {
                    // Dictation appends to the draft and reads it before the next render.
                    draftRef.current = "";
                    setTranscript(null);
                    props.onOpenChange(true);
                    void speech.start();
                  }}
                >
                  <MicIcon />
                  <T>Test model</T>
                </Button>
              ) : null
            ) : (
              <span className="text-xs text-muted-foreground">
                {speech.status?.supported === false
                  ? speech.status.reason
                  : gt`Waiting for the environment to connect`}
              </span>
            )}
          </div>
        }
      >
        {transcriptVisible ? (
          <div className="mt-3 flex items-start gap-3 rounded-lg border border-border/60 bg-muted/30 py-1 ps-3 pe-1">
            <div className="min-w-0 flex-1 py-1.5">
              <p
                role="status"
                aria-label={gt`Test transcript`}
                className="select-text whitespace-pre-wrap break-words text-sm leading-relaxed"
              >
                {preview ? (
                  <>
                    {preview.committed}
                    <span className="text-muted-foreground">{preview.tentative}</span>
                  </>
                ) : (
                  transcript
                )}
              </p>
            </div>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Close model test`}
              onClick={() => {
                speech.cancel();
                props.onOpenChange(false);
              }}
            >
              <XIcon />
            </Button>
          </div>
        ) : null}
      </ModelCard>
      <VoiceInputSetup
        environmentId={speech.transcriptionEnvironmentId}
        open={speech.setup.open}
        step={speech.setup.step}
        status={speech.status}
        model={speech.setup.model}
        language={speech.setup.language}
        downloading={speech.setup.downloading}
        error={speech.setup.error}
        onOpenChange={speech.setup.setOpen}
        onRetryCatalog={speech.setup.retryCatalog}
        onDownload={() => void speech.setup.download()}
        onCancelDownload={() => void speech.setup.cancelDownload()}
        onStartRecording={() => void speech.setup.startRecording()}
      />
    </SettingsSearchTarget>
  );
}

export function VoiceSettingsPanel() {
  const subsection = useSettingsSubsection();
  const messages = useMessages();
  const setting = useSearchableSetting();
  const gt = useGT();
  const cleanupEnabled = useCleanupGrant() !== null;
  const settings = useClientSettings();
  const warmth = microphoneWarmth(settings);
  const settingsScope = useOptionalSettingsScope();
  const destination = useVoiceTranscriptionDestination();
  const appleSpeechLocales = useAppleSpeechLocales();
  const appleSpeechLanguages =
    !appleSpeechLocales.includes(settings.speechLanguage) &&
    supportsAppleSpeechLocale(appleSpeechLocales, settings.speechLanguage)
      ? [...appleSpeechLocales, settings.speechLanguage]
      : appleSpeechLocales;
  const appleSpeechAvailable = appleSpeechLocales.length > 0;
  const appleSpeechLabel = appleSpeechAvailable
    ? APPLE_SPEECH_LABEL
    : gt`Apple Speech (unavailable)`;
  const canWriteSettings = useEnvironmentScope(destination.environmentId, AuthSettingsWriteScope);
  const [pendingCloud, setPendingCloud] = useState<{
    provider: CloudSpeechProvider;
    environmentId: EnvironmentId;
  } | null>(null);
  const { environments } = useEnvironments();
  const [microphones, setMicrophones] = useState<BrowserMicrophone[]>([]);
  const prepared = destination.cloudProvider ? null : destination.prepared;
  const catalog = useVoiceModels(
    prepared,
    destination.cloudProvider ? null : destination.environmentId,
  );

  const microphoneRefreshId = useRef(0);
  const refreshMicrophones = useStableCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const requestId = ++microphoneRefreshId.current;
    const devices = await listAudioInputs().catch(() => null);
    if (requestId !== microphoneRefreshId.current) return;
    if (devices === null) {
      setMicrophones([]);
      return;
    }
    setMicrophones(devices);
    updateMicrophoneOrder((order) => rememberMicrophones(order, devices));
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to microphone device changes while settings are open
  useEffect(() => {
    queueMicrotask(() => void refreshMicrophones());
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) return;
    const onChange = () => void refreshMicrophones();
    mediaDevices.addEventListener("devicechange", onChange);
    return () => mediaDevices.removeEventListener("devicechange", onChange);
  }, [refreshMicrophones]);
  const modelStatus = catalog.status;
  const target = settingsScope?.target;
  const members = settingsScope?.scope.members;
  const project =
    members?.find(
      (member) => member.environmentId === target?.environmentId && member.id === target.projectId,
    ) ?? members?.[0];

  const order = microphoneOrder(settings);
  const selectedMicrophone = recordingMicrophoneId(order, microphones);
  const environmentChoices = environments.map((environment) => ({
    environment,
    value: JSON.stringify(["environment", environment.environmentId]),
  }));
  const cloudGroups = environments
    .filter(
      (environment) => environment.serverConfig?.environment.capabilities.cloudVoiceTranscription,
    )
    .map((environment) => ({
      environment,
      choices: CloudSpeechProvider.literals.map((provider) => ({
        environment,
        provider,
        value: JSON.stringify(["cloud", environment.environmentId, provider]),
      })),
    }));
  const cloudChoices = cloudGroups.flatMap((group) => group.choices);
  const destinationValue = destination.device
    ? DEVICE
    : destination.cloudProvider
      ? JSON.stringify(["cloud", destination.environmentId, destination.cloudProvider])
      : destination.environmentId
        ? JSON.stringify(["environment", destination.environmentId])
        : destination.firstRunSetup
          ? UNSET
          : OFF;
  const cloudEnvironment = environments.find(
    (env) => env.environmentId === pendingCloud?.environmentId,
  );
  // OpenRouter users without settings access still manage their own model choice.
  const manageLabel =
    destination.cloudProvider === "openrouter" ? gt`Manage OpenRouter` : gt`Manage key`;
  const chosenEnvironment = environments.find(
    (environment) => environment.environmentId === destination.environmentId,
  );
  const canManageKey =
    canWriteSettings &&
    !isManagedSettingPath(chosenEnvironment?.serverConfig?.managedPolicy, "cloudSpeechCredentials");
  const chosenUnsupported =
    !destination.cloudProvider &&
    chosenEnvironment?.serverConfig != null &&
    chosenEnvironment.serverConfig.environment.capabilities.voiceTranscription !== true;
  const model = prepared && modelStatus?.supported ? modelStatus : null;
  const languageAvailable = Boolean(
    destination.cloudProvider ||
    destination.device ||
    (model &&
      (model.supportsLanguageDetection ||
        (model.languages?.length ?? 0) > 1 ||
        settings.speechLanguage !== "auto")),
  );
  const silenceFilteringAvailable =
    !destination.device && (!destination.cloudProvider || destination.cloudProvider === "xai");
  const fillerRemovalAvailable = !destination.device;
  const [confirmingCleanup, setConfirmingCleanup] = useState(false);

  return (
    <SettingsPageContainer
      searchTargetFallbacks={{
        "speech-language":
          catalog.loading || languageAvailable ? undefined : "voice-transcription-destination",
        "speech-translate-to-english":
          prepared && (catalog.loading || model?.supportsTranslation)
            ? undefined
            : "voice-transcription-destination",
        "speech-models": prepared ? undefined : "voice-transcription-destination",
        "speech-hardware":
          prepared && (catalog.loading || model) ? undefined : "voice-transcription-destination",
        "speech-streaming":
          prepared && (catalog.loading || model)
            ? catalog.loading || model?.supportsStreaming
              ? undefined
              : "speech-hardware"
            : "voice-transcription-destination",
        "speech-silence-filtering": silenceFilteringAvailable
          ? undefined
          : "voice-transcription-destination",
        "remove-filler-words": fillerRemovalAvailable
          ? undefined
          : "voice-transcription-destination",
        "transcription-test": !prepared
          ? "voice-transcription-destination"
          : !model || model.state === "missing-model"
            ? "speech-models"
            : undefined,
        "speech-cleanup-instructions": cleanupEnabled ? undefined : "speech-post-processing",
        "speech-post-processing-model":
          cleanupEnabled && settingsScope ? undefined : "speech-post-processing",
        "speech-correction-word": cleanupEnabled ? undefined : "speech-post-processing",
      }}
    >
      <SettingsSection {...subsection("voice-transcription")}>
        <SettingsRow
          {...setting("voice-transcription-destination")}
          devicePreference
          description={
            destination.environmentId && chosenUnsupported
              ? gt`${{ label: chosenEnvironment.label }} can’t transcribe audio locally. Choose another destination.`
              : undefined
          }
          control={
            <div className="flex w-full min-w-0 items-center gap-1.5 @min-[32rem]/settings-row:w-auto">
              <Select
                value={destinationValue}
                onValueChange={(value) => {
                  if (!value) return;
                  const cloud = cloudChoices.find((choice) => choice.value === value);
                  if (cloud) {
                    setPendingCloud({
                      environmentId: cloud.environment.environmentId,
                      provider: cloud.provider,
                    });
                    return;
                  }
                  setPendingCloud(null);
                  const chosen = environmentChoices.find((choice) => choice.value === value);
                  if (value === OFF) chooseAudioDestination(null);
                  else if (value === DEVICE) chooseAudioDestination({ kind: "device" });
                  else if (chosen)
                    chooseAudioDestination({
                      kind: "environment",
                      environmentId: chosen.environment.environmentId,
                    });
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={gt`Transcribe with`}
                  className="min-w-0 @min-[32rem]/settings-row:w-auto @min-[32rem]/settings-row:max-w-72"
                >
                  <SelectValue>
                    <span className="flex min-w-0 items-center gap-2">
                      {destination.device ? (
                        <LaptopIcon aria-hidden className="size-4" />
                      ) : destination.cloudProvider ? (
                        <CloudSpeechLogo provider={destination.cloudProvider} />
                      ) : destination.environmentId ? (
                        <MonitorIcon aria-hidden className="size-4" />
                      ) : destination.firstRunSetup ? null : (
                        <MicOffIcon aria-hidden className="size-4" />
                      )}
                      <span
                        className={cn(
                          "truncate",
                          destinationValue === UNSET && "text-muted-foreground",
                        )}
                      >
                        {destination.device ? (
                          appleSpeechLabel
                        ) : destination.cloudProvider ? (
                          <T>
                            <Var>{CLOUD_SPEECH_LABELS[destination.cloudProvider]}</Var>
                            <span className="text-muted-foreground">
                              {" "}
                              via{" "}
                              <Var>{chosenEnvironment?.label ?? gt`unavailable environment`}</Var>
                            </span>
                          </T>
                        ) : destination.environmentId ? (
                          (chosenEnvironment?.label ?? gt`Chosen environment (unavailable)`)
                        ) : destination.firstRunSetup ? (
                          gt`Choose where to transcribe`
                        ) : (
                          gt`Off`
                        )}
                      </span>
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value={OFF}>
                    <span className="flex items-center gap-2">
                      <MicOffIcon aria-hidden className="size-4" />
                      <T>Off</T>
                    </span>
                  </SelectItem>
                  {(appleSpeechAvailable || destination.device) && (
                    <SelectGroup>
                      <SelectGroupLabel>
                        <T>On this Mac</T>
                      </SelectGroupLabel>
                      <SelectItem value={DEVICE}>
                        <span className="flex items-center gap-2">
                          <LaptopIcon aria-hidden className="size-4" />
                          {appleSpeechLabel}
                        </span>
                      </SelectItem>
                    </SelectGroup>
                  )}
                  {environmentChoices.length > 0 && (
                    <SelectGroup>
                      <SelectGroupLabel>
                        <T>On an environment</T>
                      </SelectGroupLabel>
                      {environmentChoices.map(({ environment, value }) => (
                        <SelectItem key={value} value={value}>
                          <span className="flex items-center gap-2">
                            <MonitorIcon aria-hidden className="size-4" />
                            {environment.label}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                  {cloudGroups.map(({ environment, choices }) => (
                    <SelectGroup key={environment.environmentId}>
                      <SelectGroupLabel>
                        <T>
                          Cloud via <Var>{environment.label}</Var>
                        </T>
                      </SelectGroupLabel>
                      {choices.map(({ value, provider }) => (
                        <SelectItem
                          key={value}
                          value={value}
                          aria-label={gt`${{ provider: CLOUD_SPEECH_LABELS[provider] }} via ${{ environment: environment.label }}`}
                        >
                          <span className="flex items-center gap-2">
                            <CloudSpeechLogo provider={provider} />
                            {CLOUD_SPEECH_LABELS[provider]}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                  {destination.environmentId &&
                  (!chosenEnvironment ||
                    (destination.cloudProvider &&
                      !cloudChoices.some((option) => option.value === destinationValue))) ? (
                    <SelectItem value={destinationValue}>
                      <T>Chosen environment (unavailable)</T>
                    </SelectItem>
                  ) : null}
                </SelectPopup>
              </Select>
              {destination.cloudProvider &&
                chosenEnvironment &&
                (canManageKey || destination.cloudProvider === "openrouter") && (
                  <SharedTooltipTrigger
                    render={
                      <Button
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                        aria-label={manageLabel}
                        onClick={() => {
                          if (destination.cloudProvider)
                            setPendingCloud({
                              provider: destination.cloudProvider,
                              environmentId: chosenEnvironment.environmentId,
                            });
                        }}
                      >
                        <KeyRoundIcon aria-hidden className="size-4" />
                      </Button>
                    }
                    label={manageLabel}
                  />
                )}
            </div>
          }
        />
        {pendingCloud && cloudEnvironment && (
          <CloudVoiceConfiguration
            key={JSON.stringify(pendingCloud)}
            provider={pendingCloud.provider}
            environment={cloudEnvironment}
            active={
              destination.environmentId === pendingCloud.environmentId &&
              destination.cloudProvider === pendingCloud.provider
            }
            close={() => setPendingCloud(null)}
          />
        )}
        {!destination.cloudProvider && !destination.device && catalog.loading ? (
          <SettingsRow
            title={gt`Language`}
            control={<Skeleton shape="card" className="h-8 w-40 sm:h-7" />}
          />
        ) : null}
        {languageAvailable && (
          <SettingsRow
            {...setting("speech-language")}
            devicePreference
            title={gt`Language`}
            control={
              <SpeechLanguageSelect
                automaticLabel={
                  destination.device
                    ? gt({ context: "automatic language detection" })`Auto`
                    : undefined
                }
                model={
                  destination.device
                    ? { languages: appleSpeechLanguages, supportsLanguageDetection: true }
                    : destination.cloudProvider
                      ? cloudSpeechLanguages
                      : model
                }
              />
            }
          />
        )}
        {model?.supportsTranslation ? (
          <SettingsRow
            {...setting("speech-translate-to-english")}
            title={gt`Translate to English`}
            devicePreference
            control={
              <SettingsSwitch
                aria-label={gt`Translate to English`}
                checked={settings.speechTranslateToEnglish}
                onCheckedChange={(checked) =>
                  void updateClientSettings({ speechTranslateToEnglish: checked })
                }
              />
            }
          />
        ) : null}
        {silenceFilteringAvailable && (
          <SettingsRow
            {...setting("speech-silence-filtering")}
            devicePreference
            control={
              <SettingsSwitch
                aria-label={gt`Skip silence`}
                checked={settings.speechSilenceFiltering}
                onCheckedChange={(checked) =>
                  void updateClientSettings({ speechSilenceFiltering: checked })
                }
              />
            }
          />
        )}
        {fillerRemovalAvailable && (
          <SettingsRow
            {...setting("remove-filler-words")}
            devicePreference
            control={
              <SettingsSwitch
                aria-label={gt`Remove filler words`}
                checked={settings.speechRemoveFillerWords}
                onCheckedChange={(checked) =>
                  void updateClientSettings({ speechRemoveFillerWords: checked })
                }
              />
            }
          />
        )}
        {catalog.connection ? (
          <SpeechModelBrowser
            key={catalog.connection.environmentId}
            prepared={catalog.connection}
            catalog={catalog}
            testEnvironmentId={
              project?.environmentId ?? target?.environmentId ?? catalog.connection.environmentId
            }
            projectId={project?.id ?? null}
            projectName={project?.title ?? null}
          />
        ) : null}
        {prepared && <AdvancedSpeechSettings prepared={prepared} catalog={catalog} />}
      </SettingsSection>

      <SettingsSection id="voice-input" title={gt`Input`}>
        <SettingsRow
          {...setting("dictation-shortcut-mode")}
          devicePreference
          control={
            <Select
              value={settings.voiceShortcutMode}
              onValueChange={(value) => {
                if (value)
                  void updateClientSettings({ voiceShortcutMode: value as VoiceShortcutMode });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Dictation shortcut mode`}>
                <SelectValue>{messages(SHORTCUT_MODES[settings.voiceShortcutMode])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {(Object.keys(SHORTCUT_MODES) as VoiceShortcutMode[]).map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {messages(SHORTCUT_MODES[mode])}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          {...setting("voice-microphone")}
          control={
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={gt`Refresh microphones`}
                  onClick={() => void refreshMicrophones()}
                >
                  <RefreshCwIcon />
                </Button>
              }
              label={
                <>
                  <T>Refresh microphones</T>
                </>
              }
            />
          }
        >
          <div className="mt-2 pb-2">
            <DeviceEditorLock>
              <MicrophoneOrderList order={order} devices={microphones} />
            </DeviceEditorLock>
          </div>
        </SettingsRow>
        <MicrophoneTest
          key={selectedMicrophone}
          microphoneId={selectedMicrophone}
          onMicrophoneAccess={() => void refreshMicrophones()}
        />
        <SettingsRow
          {...setting("voice-keep-microphone-warm")}
          devicePreference
          control={
            <Select
              value={warmth}
              onValueChange={(value) => {
                if (value)
                  void updateClientSettings({
                    voiceMicrophoneWarmth: value as VoiceMicrophoneWarmth,
                    voiceKeepMicrophoneWarm: value === "always",
                  });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Keep the microphone warm`}>
                <SelectValue>{messages(MICROPHONE_WARMTHS[warmth])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {(Object.keys(MICROPHONE_WARMTHS) as VoiceMicrophoneWarmth[]).map((option) => (
                  <SelectItem key={option} value={option}>
                    {messages(MICROPHONE_WARMTHS[option])}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>

      <SettingsSection id="voice-dictionary" title={gt`Dictionary`}>
        <SettingsRow {...setting("speech-dictionary")} title={gt`Your dictionary`}>
          <div className="mt-3 pb-2">
            <DeviceEditorLock>
              <DictionaryEditor
                label={gt`dictionary`}
                words={settings.speechCustomWords}
                onChange={(words) => void updateClientSettings({ speechCustomWords: words })}
              />
            </DeviceEditorLock>
          </div>
        </SettingsRow>
        <ProjectDictionaryRow />
      </SettingsSection>

      <SettingsSection id={setting("speech-post-processing").id} title={gt`Cleanup`}>
        <SettingsRow
          title={gt`Clean up transcripts`}
          devicePreference
          control={
            <SettingsSwitch
              aria-label={gt`Clean up transcripts`}
              checked={cleanupEnabled}
              onCheckedChange={(checked) =>
                checked ? setConfirmingCleanup(true) : chooseTranscriptCleanup(false)
              }
            />
          }
        />
        <AlertDialog open={confirmingCleanup} onOpenChange={setConfirmingCleanup}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <T>Turn on transcript cleanup?</T>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <T>
                  Each transcript and the nearby draft text are sent to the cleanup model. Audio
                  never is.
                </T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                onClick={() => {
                  chooseTranscriptCleanup(true);
                  setConfirmingCleanup(false);
                }}
              >
                <T>Turn on</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
        {cleanupEnabled ? (
          <SettingsRow
            id={catalog.loading ? undefined : setting("speech-cleanup-instructions").id}
            title={gt`Instructions`}
            devicePreference
            control={
              <Select
                value={settings.speechPostProcessingPrompt.mode}
                onValueChange={(value) => {
                  if (value === "default" || value === "custom")
                    void updateClientSettings({
                      speechPostProcessingPrompt: {
                        mode: value,
                        customInstructions:
                          value === "custom" &&
                          !settings.speechPostProcessingPrompt.customInstructions.trim()
                            ? DEFAULT_SPEECH_POST_PROCESSING_PROMPT
                            : settings.speechPostProcessingPrompt.customInstructions,
                      },
                    });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Cleanup instructions`}>
                  <SelectValue>
                    {settings.speechPostProcessingPrompt.mode === "custom"
                      ? gt`Custom`
                      : gt`Built-in`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value="default">
                    <T>Built-in</T>
                  </SelectItem>
                  <SelectItem value="custom">
                    <T>Custom</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          >
            {settings.speechPostProcessingPrompt.mode === "custom" ? (
              <div className="mt-3 pb-2">
                <DeviceEditorLock>
                  <Textarea
                    aria-label={gt`Custom cleanup instructions`}
                    maxLength={10_000}
                    value={settings.speechPostProcessingPrompt.customInstructions}
                    onChange={(event) =>
                      void updateClientSettings({
                        speechPostProcessingPrompt: {
                          mode: "custom",
                          customInstructions: event.target.value,
                        },
                      })
                    }
                  />
                </DeviceEditorLock>
              </div>
            ) : null}
          </SettingsRow>
        ) : null}
        {cleanupEnabled && settingsScope !== null ? <CleanupModelRow /> : null}
        {cleanupEnabled ? (
          <SettingsRow
            {...setting("speech-correction-word")}
            id={catalog.loading ? undefined : setting("speech-correction-word").id}
            devicePreference
            control={
              <Input
                key={settings.speechCorrectionWord}
                defaultValue={settings.speechCorrectionWord}
                maxLength={50}
                placeholder={gt`scratch that`}
                aria-label={gt`Correction phrase`}
                className="@min-[32rem]/settings-row:w-40"
                onBlur={(event) => {
                  const next = event.target.value.trim();
                  if (next !== settings.speechCorrectionWord)
                    void updateClientSettings({ speechCorrectionWord: next });
                }}
              />
            }
          />
        ) : null}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
