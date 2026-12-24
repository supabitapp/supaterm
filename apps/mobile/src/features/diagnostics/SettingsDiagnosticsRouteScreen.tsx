import { DiagnosticLogSection } from "./DiagnosticLogSection";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import * as Application from "expo-application";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import {
  formatStartupCrashReport,
  parseStartupCrashRecords,
  type StartupCrashRecord,
} from "./crash-log-model";
import { T, useGT } from "gt-react-native";

// expo-updates retains only seven days of logs.
const LOG_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type CrashLogState =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | { readonly status: "ready"; readonly records: ReadonlyArray<StartupCrashRecord> };

class CrashLogReadError extends Schema.TaggedError<CrashLogReadError>()("CrashLogReadError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "Could not read the expo-updates log.";
  }
}

// Not kept alive: each visit to the screen re-reads the log.
const crashLogAtom = Atom.make(
  Effect.tryPromise({
    try: () => Updates.readLogEntriesAsync(LOG_WINDOW_MS),
    catch: (cause) => new CrashLogReadError({ cause }),
  }).pipe(
    Effect.map((entries): CrashLogState => ({
      status: "ready",
      records: parseStartupCrashRecords(entries),
    })),
    Effect.catch((error) =>
      Effect.logWarning("[diagnostics] could not read the expo-updates log", error).pipe(
        Effect.as<CrashLogState>({ status: "unavailable" }),
      ),
    ),
  ),
).pipe(Atom.withLabel("mobile:diagnostics-crash-log"));

const UNAVAILABLE_CRASH_LOG_ATOM = Atom.make(
  AsyncResult.success<CrashLogState>({ status: "unavailable" }),
);

function useCrashLogState(): CrashLogState {
  const result = useAtomValue(Updates.isEnabled ? crashLogAtom : UNAVAILABLE_CRASH_LOG_ATOM);
  return AsyncResult.isSuccess(result) ? result.value : { status: "loading" };
}

function appIdentity() {
  return {
    version: Constants.expoConfig?.version ?? "0.0.0",
    build: Application.nativeBuildVersion ?? "dev",
  };
}

export function SettingsDiagnosticsRouteScreen() {
  const insets = useSafeAreaInsets();
  const state = useCrashLogState();
  const gt = useGT();
  const [copied, setCopied] = useState(false);

  const records = state.status === "ready" ? state.records : [];
  const copyReport = async () => {
    const ok = await tryCopyTextWithHaptic(formatStartupCrashReport(records, appIdentity()), {
      target: "crash report",
    });
    if (ok) setCopied(true);
  };

  return (
    <SettingsScreen title={gt`Diagnostics`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <DiagnosticLogSection />
        <SettingsSection
          title={gt`Startup crashes`}
          footer={
            records.length > 0
              ? gt`Paste the report into a GitHub issue. It contains the app version, the JavaScript error message, and the component stack. Error messages can quote values from the app, so read it over before sharing.`
              : undefined
          }
        >
          {state.status === "loading" ? (
            <ListRowLayout leading={<AppActivityIndicator />} label={<T>Reading crash log…</T>} />
          ) : state.status === "unavailable" ? (
            <ListRowLayout
              icon="exclamationmark.triangle"
              label={gt`Crash log unavailable`}
              description={gt`Startup crash records are only kept in store and TestFlight builds.`}
            />
          ) : records.length === 0 ? (
            <ListRowLayout
              icon="checkmark.circle"
              label={gt`No startup crashes`}
              description={gt`Nothing has taken the app down during launch in the last 7 days.`}
            />
          ) : (
            records.map((record, index) => (
              <CrashRow key={record.timestamp} record={record} first={index === 0} />
            ))
          )}
          {records.length > 0 ? (
            <>
              <ListRowSeparator />
              <SettingsActionRow
                icon={copied ? "checkmark" : "doc.on.doc"}
                label={copied ? gt`Copied` : gt`Copy crash report`}
                onPress={() => void copyReport()}
              />
            </>
          ) : null}
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}

function CrashRow(props: { readonly record: StartupCrashRecord; readonly first: boolean }) {
  const { record } = props;
  return (
    <>
      {props.first ? null : <ListRowSeparator />}
      <View className="gap-1.5 p-4">
        <Text textRole="footnote" className="text-foreground-muted">
          {new Date(record.timestamp).toLocaleString()}
        </Text>
        <Text selectable className="text-base leading-snug text-danger-foreground">
          {record.description}
        </Text>
        {record.frames.length > 0 ? (
          <Text selectable className="font-mono text-xs leading-snug text-foreground-muted">
            {record.frames.slice(0, 4).join("\n")}
          </Text>
        ) : null}
      </View>
    </>
  );
}
