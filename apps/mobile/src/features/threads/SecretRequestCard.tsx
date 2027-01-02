import { useAtomValue } from "@effect/atom-react";
import { WorkLogStaticRow } from "./work-log-layout";
import { agentRequestDisplayIsLogRow } from "@supaterm/client-runtime/agent-request";
import * as Function from "effect/Function";
import {
  secretRequestAnswerInput,
  secretRequestDisplay,
  secretRequestFailureMessage,
  secretRequestInputs,
  SECRET_REQUEST_PRIVACY_LABEL,
  SECRET_REQUEST_PRIVACY_NOTE,
  secretRequestLink,
  secretRequestReference,
  configuredSecretSources,
  secretRequestValue,
  type SecretRequestItem,
  type SecretRequestReply,
  type SecretRequestSource,
} from "@supaterm/client-runtime/secret-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { AuthProvidersManageScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@supaterm/contracts/orchestrationV2";
import type { SecretProviderId } from "@supaterm/contracts/secretReference";
import type { ServerSettings } from "@supaterm/contracts/settings";
import {
  POP_DIRECTIONAL_ISOLATE,
  textDirection,
  textDirectionIsolate,
  withTextDirectionMark,
} from "@supaterm/shared/textDirection";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Platform, Pressable, TextInput, View, type ColorValue } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { SecretTextInput } from "../../components/ui/SecretTextInput";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { useGT, useMessages } from "gt-react-native";

const LOCK_SYMBOL: AppSymbolName = { ios: "lock", android: "lock" };
const PRIVATE_SYMBOL: AppSymbolName = { ios: "checkmark.shield", android: "lock" };
const EXPIRED_SYMBOL: AppSymbolName = "clock";
type FillSecret = (value: string, consume: () => boolean) => boolean;
const pendingRequests = new Map<string, Set<FillSecret>>();

/** Web's paste fill: the newest pending card in the thread with an empty secret field takes the key. */
export function fillPendingSecretRequest(
  environmentId: EnvironmentId,
  threadId: string,
  value: string,
  /** Takes the key out of the draft; false leaves the field empty. */
  consume: () => boolean,
) {
  const requests = pendingRequests.get(`${environmentId}\u0000${threadId}`);
  return requests ? [...requests].reverse().some((fill) => fill(value, consume)) : false;
}

const NO_SOURCES: ReadonlyArray<SecretRequestSource> = [];
const EMPTY_SECRET_PROVIDERS: ServerSettings["secretProviders"] = {};

export function SecretRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly iconColor: ColorValue;
  /** Keeps the chat still while text in the card is selected. Absent outside the chat. */
  readonly holdPosition?: (() => (() => void) | undefined) | undefined;
  readonly continuesWorkLog?: boolean | undefined;
}) {
  const messages = useMessages();
  const { item, visibility } = props.projectedItem;
  if (item.type !== "secret_request") return null;
  const display = secretRequestDisplay(item, visibility, messages);
  if (agentRequestDisplayIsLogRow(display)) {
    const icon: AppSymbolName =
      display.kind === "pending-elsewhere"
        ? LOCK_SYMBOL
        : display.outcome === "saved"
          ? "checkmark"
          : "minus";
    return (
      <WorkLogStaticRow
        symbol={icon}
        iconColor={props.iconColor}
        continues={props.continuesWorkLog}
      >
        {item.label} · {display.label}
      </WorkLogStaticRow>
    );
  }
  if (display.kind === "pending") {
    return (
      <PendingSecretRequestForm
        environmentId={props.environmentId}
        item={item}
        holdPosition={props.holdPosition}
        iconColor={props.iconColor}
      />
    );
  }
  return (
    <View className="mb-3 flex-row items-start gap-2.5 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="pt-0.5">
        <SymbolView name={EXPIRED_SYMBOL} size={15} tintColor={props.iconColor} type="monochrome" />
      </View>
      <View className="flex-1 gap-1">
        <Text className="font-supaterm-bold text-base text-foreground">
          {`${textDirectionIsolate(item.label)}${item.label}${POP_DIRECTIONAL_ISOLATE} · ${display.label}`}
        </Text>
        <Text className="font-sans text-sm leading-5 text-foreground-muted">{display.hint}</Text>
      </View>
    </View>
  );
}

function PendingSecretRequestForm(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SecretRequestItem;
  readonly iconColor: ColorValue;
  readonly holdPosition?: (() => (() => void) | undefined) | undefined;
}) {
  const messages = useMessages();
  const gt = useGT();
  const { item } = props;
  const answer = useAtomCommand(serverEnvironment.answerSecretRequest, {
    label: "answer secret request",
    // The failure cause holds the request; keep it out of the console.
    reportFailure: false,
    reportDefect: false,
  });
  const canAnswer = useAtomValue(
    serverEnvironment.answerSecretRequest.permissionAtom(props.environmentId),
  );
  const inputs = secretRequestInputs(item, messages);
  const multiple = item.fields !== undefined;
  const configAtom = serverEnvironment.configValueAtom(props.environmentId);
  const supportsReferences = useAtomValue(
    configAtom,
    (config) => config?.secretProviderSettings === true,
  );
  const secretProviders = useAtomValue(
    configAtom,
    (config) => config?.settings.secretProviders ?? EMPTY_SECRET_PROVIDERS,
  );
  // The server accepts a reference answer only with this scope; without it the card is typed.
  const canUseReferences = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  // A reference answers one value, so a card with fields is always typed.
  const sources =
    multiple || !canUseReferences || !supportsReferences
      ? NO_SOURCES
      : configuredSecretSources(secretProviders, messages);
  const [sourceId, setSourceId] = useState<SecretProviderId | null>(null);
  const source = sources.find((candidate) => candidate.id === sourceId) ?? null;
  const [reference, setReference] = useState("");
  const [values, renderValues] = useState<Readonly<Record<string, string>>>({});
  // Two pastes, or typing and a paste, can share a frame; the later one must see the earlier one.
  const latestValues = useRef(values);
  const setValues = (next: typeof values) => {
    latestValues.current = next;
    renderValues(next);
  };
  const [submitting, setSubmitting] = useState(false);
  const locked = submitting || !canAnswer;
  const [error, setError] = useState<string | null>(null);
  // Submit then a tap can both run before a re-render; this guard is synchronous.
  const inFlight = useRef(false);
  const releasePosition = useRef<(() => void) | undefined>(undefined);
  const endSelection = () => {
    releasePosition.current?.();
    releasePosition.current = undefined;
  };
  const fill = useEffectEvent((value: string, consume: () => boolean) => {
    if (inFlight.current || !canAnswer || source !== null) return false;
    const input = inputs.find(
      (candidate) =>
        candidate.masked && !secretRequestValue(latestValues.current, candidate.key).trim(),
    );
    if (!input) return false;
    if (consume()) {
      setError(null);
      setValues({ ...latestValues.current, [input.key]: value });
    }
    return true;
  });
  const requestKey = `${props.environmentId}\u0000${item.threadId}`;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- register the mounted request as a paste target for this thread
  useEffect(() => {
    const requests = pendingRequests.get(requestKey) ?? new Set<FillSecret>();
    const take: FillSecret = (value, consume) => fill(value, consume);
    pendingRequests.set(requestKey, requests.add(take));
    return () => {
      requests.delete(take);
      if (!requests.size) pendingRequests.delete(requestKey);
    };
  }, [requestKey]);

  const send = async (reply: SecretRequestReply) => {
    const input = secretRequestAnswerInput(item, reply);
    if (input === null || inFlight.current || !canAnswer) return;
    endSelection();
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    // A filled login leaving the screen makes the system offer to save it as a password.
    if (reply.type === "save") setValues({});
    const result = await answer({ environmentId: props.environmentId, input }).finally(() => {
      inFlight.current = false;
      setSubmitting(false);
    });
    if (result._tag === "Success") {
      setReference("");
      return;
    }
    if (reply.type === "save") setValues(reply.values);
    if (!isAtomCommandInterrupted(result)) {
      Function.pipe(
        squashAtomCommandFailure(result),
        (failure) => secretRequestFailureMessage(failure, messages),
        setError,
      );
    }
  };
  const save = (typed: Readonly<Record<string, string>>) => {
    if (source === null) {
      void send({ type: "save", values: typed });
    } else if (secretRequestReference(source, reference) === undefined) {
      setError(source.invalidReferenceMessage);
    } else {
      void send({ type: "reference", source, reference });
    }
  };
  const incomplete =
    source === null
      ? secretRequestAnswerInput(item, { type: "save", values }) === null
      : reference.trim().length === 0;
  const link = secretRequestLink(item);

  return (
    <View
      className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4"
      onTouchStart={(event) => {
        if (Platform.OS === "ios" && event.target === TextInput.State.currentlyFocusedInput()) {
          releasePosition.current = props.holdPosition?.();
        }
      }}
      onBlur={endSelection}
    >
      <View className="gap-1">
        <Text
          className="font-supaterm-bold text-base text-foreground"
          numberOfLines={1}
          style={{ writingDirection: textDirection(item.label) }}
        >
          {withTextDirectionMark(item.label)}
        </Text>
        {item.reason.trim() ? (
          <Text
            className="font-sans text-sm leading-5 text-foreground-muted"
            selectable
            style={{ writingDirection: textDirection(item.reason) }}
          >
            {withTextDirectionMark(item.reason)}
          </Text>
        ) : null}
      </View>
      {link !== null ? (
        <View className="gap-1.5">
          <Button
            label={gt`Open ${{ host: link.host }}`}
            tone="secondary"
            fullWidth
            onPress={() => void tryOpenExternalUrl(link.href, "secret-request")}
          />
          {/* A link found in the reason is already shown there. */}
          {item.url !== undefined ? (
            <Text selectable className="font-mono text-xs text-foreground-muted">
              {item.url}
            </Text>
          ) : null}
        </View>
      ) : null}
      {sources.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          <Chip
            label={gt({ context: "noun, enter the secret value directly" })`Value`}
            size="small"
            selected={source === null}
            disabled={locked}
            onPress={() => {
              setSourceId(null);
              setError(null);
            }}
          />
          {sources.map((candidate) => (
            <Chip
              key={candidate.id}
              label={candidate.label}
              size="small"
              selected={candidate.id === source?.id}
              disabled={locked}
              onPress={() => {
                setSourceId(candidate.id);
                setError(null);
              }}
            />
          ))}
        </View>
      ) : null}
      {source !== null ? (
        <AppTextInput
          key={source.id}
          accessibilityLabel={gt`${{ label: item.label }} reference in ${{ source: source.label }}`}
          placeholder={source.referencePlaceholder}
          value={reference}
          onChangeText={(next) => {
            setReference(next);
            setError(null);
          }}
          editable={!locked}
          autoCorrect={false}
          autoCapitalize="none"
          autoComplete="off"
          textContentType="none"
          importantForAutofill="no"
          spellCheck={false}
          returnKeyType="done"
          onSubmitEditing={() => save(values)}
        />
      ) : null}
      {(source === null ? inputs : []).map((input) => {
        const value = secretRequestValue(values, input.key);
        const onChangeText = (next: string) =>
          setValues({ ...latestValues.current, [input.key]: next });
        // The field's own text, so a submit never uses a stale render of it.
        const onSubmit = (next: string) => save({ ...values, [input.key]: next });
        return (
          <View key={input.key} className="gap-1.5">
            {item.fields === undefined ? null : (
              <Text
                className="font-sans text-xs text-foreground-muted"
                style={{ writingDirection: input.labelDirection }}
              >
                {withTextDirectionMark(input.label, input.labelDirection)}
              </Text>
            )}
            {input.masked ? (
              <SecretTextInput
                showPasteButton
                accessibilityLabel={input.label}
                placeholder={input.placeholder}
                value={value}
                onChangeText={onChangeText}
                editable={!locked}
                onSubmitEditing={onSubmit}
              />
            ) : (
              <AppTextInput
                accessibilityLabel={input.label}
                placeholder={input.placeholder}
                value={value}
                onChangeText={onChangeText}
                editable={!locked}
                autoCorrect={false}
                autoCapitalize="none"
                autoComplete="off"
                textContentType="none"
                importantForAutofill="no"
                spellCheck={false}
                returnKeyType="done"
                onSubmitEditing={(event) => onSubmit(event.nativeEvent.text)}
              />
            )}
          </View>
        );
      })}
      {error !== null ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="font-sans text-sm text-danger-foreground"
        >
          {error}
        </Text>
      ) : null}
      <Button
        label={gt({ context: "verb, button" })`Send`}
        tone="primary"
        fullWidth
        disabled={locked || incomplete}
        onPress={() => save(values)}
      />
      <View className="flex-row items-center justify-between gap-2">
        <Pressable
          accessibilityRole="button"
          className="min-h-11 flex-1 flex-row items-center gap-1.5"
          onPress={() =>
            Dialog.alert(withTextDirectionMark(item.label), messages(SECRET_REQUEST_PRIVACY_NOTE))
          }
        >
          <SymbolView
            name={PRIVATE_SYMBOL}
            size={13}
            tintColor={props.iconColor}
            type="monochrome"
          />
          <Text className="flex-1 font-sans text-xs text-foreground-muted" numberOfLines={1}>
            {messages(SECRET_REQUEST_PRIVACY_LABEL)}
          </Text>
        </Pressable>
        <Button
          label={gt({ context: "verb, refuses the secret request" })`Decline`}
          tone="text"
          disabled={locked}
          onPress={() => void send({ type: "decline" })}
        />
      </View>
    </View>
  );
}
