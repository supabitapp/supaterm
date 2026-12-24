import { DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import {
  SIDE_PULSE_EFFECTS,
  type DesktopSidePulseBridge,
  type SidePulseColor,
  type SidePulseDeviceState,
  type SidePulseEffect,
  type SidePulseEjectGuardStatus,
  type SidePulseLedState,
  type SidePulseSettings as SidePulseSettingsValue,
} from "@supaterm/contracts/sidePulse";
import { sidePulseEffectUsesColor, sidePulseLightColor } from "@supaterm/shared/sidePulsePrograms";
import { mSource, msg, T, useGT, useMessages, type Msg } from "gt-react";
import { useEffect, useState } from "react";

import { useDesktopDeviceState } from "../../../hooks/useDesktopDeviceState";
import { updateClientSettings, useClientSettings } from "../../../hooks/useSettings";
import type { MessageResolver } from "../../../i18n/messages";
import { cn, isMacPlatform } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { SettingsSwitch } from "../../settings/SettingsSwitch";
import { BrightnessSlider } from "../../settings/BrightnessSlider";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "../../settings/settingsLayout";
import { useSearchableSetting } from "../../settings/settingsSearch";
import { getSidePulseBridge } from "../sidePulseBridge";
import { SidePulseColorPicker } from "./SidePulseColorPicker";
import { SidePulseLedPreview } from "./SidePulseLedPreview";

type Tone = "muted" | "success" | "error";

const TONE_TEXT_CLASS_NAMES: Readonly<Record<Tone, string>> = {
  muted: "text-muted-foreground",
  success: "text-success-foreground",
  error: "text-destructive-foreground",
};

const isMacHost = isMacPlatform(navigator.platform);

const DEFAULT_DESCRIPTION = msg("Show what your agents are doing on SidePulse Pro.");

const LIGHTS: ReadonlyArray<{
  readonly state: SidePulseLedState;
  readonly title: string | Msg;
  readonly description: string;
}> = [
  {
    state: "attention",
    title: msg("Needs you"),
    description: msg("An agent is waiting for your approval or answer, or failed"),
  },
  {
    state: "working",
    title: msg({ context: "SidePulse light state" })`Working`,
    description: msg("An agent is running"),
  },
  {
    state: "done",
    title: msg({ context: "SidePulse light state" })`Done`,
    description: msg("An agent finished with a reply you have not seen"),
  },
  {
    state: "idle",
    title: msg({ context: "SidePulse light state" })`Idle`,
    description: msg("Nothing needs you"),
  },
];

const EFFECT_LABELS: Readonly<Record<SidePulseEffect, string | Msg>> = {
  solid: msg({ context: "SidePulse light effect" })`Solid`,
  breathe: msg({ context: "SidePulse light effect" })`Breathe`,
  pulse: msg({ context: "SidePulse light effect" })`Pulse`,
  heartbeat: msg({ context: "SidePulse light effect" })`Heartbeat`,
  glow: msg({ context: "SidePulse light effect" })`Glow`,
  roll: msg({ context: "SidePulse light effect" })`Roll`,
  ripple: msg({ context: "SidePulse light effect" })`Ripple`,
  scanner: msg({ context: "SidePulse light effect" })`Scanner`,
  twinkle: msg({ context: "SidePulse light effect" })`Twinkle`,
  rainbow: msg({ context: "SidePulse light effect" })`Rainbow`,
  spectrum: msg({ context: "SidePulse light effect" })`Spectrum`,
};

const DEFAULTS = DEFAULT_CLIENT_SETTINGS.sidePulse;

function updateSidePulseSettings(patch: Partial<SidePulseSettingsValue>) {
  return updateClientSettings((current) => ({ sidePulse: { ...current.sidePulse, ...patch } }));
}

function updateSidePulseLight(
  light: SidePulseLedState,
  change: { readonly effect?: SidePulseEffect; readonly color?: SidePulseColor | null },
) {
  return updateClientSettings(({ sidePulse }) => ({
    sidePulse: {
      ...sidePulse,
      effects: { ...sidePulse.effects, [light]: change.effect ?? sidePulse.effects[light] },
      colors: {
        ...sidePulse.colors,
        [light]: change.color === undefined ? sidePulse.colors[light] : change.color,
      },
    },
  }));
}

function EffectSelect({
  label,
  effect,
  onChange,
}: {
  readonly label: string;
  readonly effect: SidePulseEffect;
  readonly onChange: (effect: SidePulseEffect) => void;
}) {
  const messages = useMessages();
  return (
    <Select
      value={effect}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger
        variant="ghost"
        size="comfortable"
        className="min-w-0 flex-1 @min-[32rem]/settings-row:w-40 @min-[32rem]/settings-row:flex-none"
        aria-label={label}
      >
        <SelectValue>{messages(EFFECT_LABELS[effect])}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {SIDE_PULSE_EFFECTS.map((option) => (
          <SelectItem key={option} value={option}>
            {messages(EFFECT_LABELS[option])}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function SidePulseLightRow({
  light,
  settings,
  showing,
  bridge,
}: {
  readonly light: (typeof LIGHTS)[number];
  readonly settings: SidePulseSettingsValue;
  readonly showing: boolean;
  readonly bridge: DesktopSidePulseBridge;
}) {
  const gt = useGT();
  const messages = useMessages();
  const title = messages(light.title);
  const [draftColor, setDraftColor] = useState<SidePulseColor | null>(null);
  const shown =
    draftColor === null
      ? settings
      : { ...settings, colors: { ...settings.colors, [light.state]: draftColor } };
  const effect = settings.effects[light.state];
  const color = sidePulseLightColor(light.state, shown);
  const ownColor = sidePulseLightColor(light.state, DEFAULTS);
  const customized =
    effect !== DEFAULTS.effects[light.state] || settings.colors[light.state] !== null;
  // The LEDs play each pick after it saves, so the device never previews the previous choice.
  const save = (change: Parameters<typeof updateSidePulseLight>[1]) =>
    void updateSidePulseLight(light.state, change)
      .then(() => bridge.preview(light.state))
      .catch(() => undefined);
  const saveColor = (picked: SidePulseColor) => {
    setDraftColor(null);
    save({ color: picked === ownColor ? null : picked });
  };

  return (
    <SettingsRow
      title={
        <span className="flex flex-wrap items-baseline gap-x-2">
          {title}
          {showing ? (
            <span className="text-xs font-normal text-muted-foreground">
              <T>Showing now</T>
            </span>
          ) : null}
        </span>
      }
      description={messages(light.description)}
      resetAction={
        customized ? (
          <SettingResetButton
            label={gt({
              context: "setting name in a reset button label",
            })`${{ name: title }} light`}
            onClick={() => save({ effect: DEFAULTS.effects[light.state], color: null })}
          />
        ) : null
      }
      control={
        <div className="flex w-full flex-wrap items-center gap-2 @min-[32rem]/settings-row:w-auto">
          <SidePulseLedPreview ledState={light.state} settings={shown} fallbackColor={color} />
          <div className="flex min-w-0 grow basis-44 items-center gap-1 @min-[32rem]/settings-row:basis-auto">
            {sidePulseEffectUsesColor(effect) ? (
              <SidePulseColorPicker
                label={gt`${{ name: title }} color`}
                color={color}
                custom={settings.colors[light.state] !== null}
                onPreview={setDraftColor}
                onCommit={saveColor}
                onClose={() => {
                  if (draftColor !== null) saveColor(draftColor);
                }}
                onReset={() => save({ color: null })}
              />
            ) : (
              <span aria-hidden className="size-11 shrink-0 sm:size-10" />
            )}
            <EffectSelect
              label={gt`${{ name: title }} effect`}
              effect={effect}
              onChange={(next) => save({ effect: next })}
            />
          </div>
        </div>
      }
    />
  );
}

function connectionSummary(
  enabled: boolean,
  state: SidePulseDeviceState | null,
  resolve: MessageResolver = mSource,
): { readonly label: string | null; readonly description: string; readonly tone: Tone } {
  const defaultDescription = resolve(DEFAULT_DESCRIPTION);
  if (!enabled) {
    return {
      label: resolve(msg({ context: "SidePulse is turned off" })`Off`),
      description: defaultDescription,
      tone: "muted",
    };
  }
  if (state === null || !state.enabled) {
    return { label: null, description: defaultDescription, tone: "muted" };
  }
  if (state.devices.length === 0) {
    return {
      label: resolve(msg("Not detected")),
      description: resolve(msg("Insert SidePulse Pro in the SD card slot.")),
      tone: "muted",
    };
  }
  const errors = new Set(state.devices.map((device) => device.error));
  if (errors.has("access-denied")) {
    return {
      label: resolve(msg("No access")),
      description: isMacHost
        ? resolve(
            msg(
              "Allow Supaterm to use removable volumes in System Settings > Privacy & Security > Files & Folders.",
            ),
          )
        : resolve(
            msg(
              "Supaterm can't open the SidePulse volume. Make sure your user can read and write it.",
            ),
          ),
      tone: "error",
    };
  }
  if (errors.has("read-only")) {
    return {
      label: resolve(msg("Can't write")),
      description: resolve(msg("This computer doesn't allow writing to the SidePulse volume.")),
      tone: "error",
    };
  }
  if (errors.has("write-failed")) {
    return {
      label: resolve(msg("Write failed")),
      description: resolve(msg("Supaterm couldn't update the LEDs. It keeps trying.")),
      tone: "error",
    };
  }
  return {
    label: resolve(msg({ context: "device connection status" })`Connected`),
    description: defaultDescription,
    tone: "success",
  };
}

const EJECT_GUARD_DESCRIPTION = msg(
  "macOS ejects SidePulse when a locked Mac wakes from deep sleep. This helper keeps it connected and needs your administrator password.",
);

const INSTALL_COPY = {
  action: msg("Install…"),
  pending: msg("Installing…"),
  failed: msg("Couldn't install the helper. Try again."),
};
const REMOVE_COPY = {
  action: msg("Remove…"),
  pending: msg("Removing…"),
  failed: msg("Couldn't remove the helper. Try again."),
};

function SidePulseEjectGuardRow({ bridge }: { readonly bridge: DesktopSidePulseBridge }) {
  const searchableSetting = useSearchableSetting();
  const messages = useMessages();
  const [status, setStatus] = useState<SidePulseEjectGuardStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reads the helper's install state from the desktop main process once
  useEffect(() => {
    let current = true;
    void bridge.getEjectGuardStatus().then(
      (next) => {
        if (current) setStatus(next);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [bridge]);

  if (status === null || status === "unavailable") return null;
  const installed = status === "installed";
  const copy = installed ? REMOVE_COPY : INSTALL_COPY;
  const toggle = () => {
    setPending(true);
    setFailed(false);
    bridge
      .setEjectGuardInstalled(!installed)
      .then(setStatus, () => setFailed(true))
      .finally(() => setPending(false));
  };

  return (
    <SettingsRow
      {...searchableSetting("sidepulse-eject-guard")}
      description={
        failed ? (
          <span role="alert" className="text-destructive-foreground">
            {messages(copy.failed)}
          </span>
        ) : (
          messages(EJECT_GUARD_DESCRIPTION)
        )
      }
      control={
        <>
          {installed ? (
            <span role="status" className="text-xs text-success-foreground">
              <T>Installed</T>
            </span>
          ) : null}
          <Button
            size="comfortable"
            variant={installed ? "ghost-muted" : "outline"}
            disabled={pending}
            onClick={toggle}
          >
            {pending ? messages(copy.pending) : messages(copy.action)}
          </Button>
        </>
      }
    />
  );
}

export function SidePulseSettings() {
  const bridge = getSidePulseBridge();
  if (bridge === null) return null;
  return <SidePulseSettingsPage bridge={bridge} />;
}

function SidePulseSettingsPage({ bridge }: { readonly bridge: DesktopSidePulseBridge }) {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const settings = useClientSettings((current) => current.sidePulse);
  const state = useDesktopDeviceState(bridge);
  const connection = searchableSetting("sidepulse-enabled");
  const summary = connectionSummary(settings.enabled, state, messages);
  const devices = settings.enabled && state?.enabled ? state.devices : [];
  const showing = devices.length > 0 ? (state?.preview ?? state?.ledState ?? null) : null;

  return (
    <SettingsPageContainer>
      <SettingsSection id="sidepulse-connection" title={gt`Connection`}>
        <SettingsRow
          id={connection.id}
          title={
            <span className="flex flex-wrap items-baseline gap-x-2">
              {devices.length > 0
                ? devices.map((device) => device.name).join(", ")
                : connection.title}
              {summary.label ? (
                <span
                  role="status"
                  className={cn("text-xs font-normal", TONE_TEXT_CLASS_NAMES[summary.tone])}
                >
                  {summary.label}
                </span>
              ) : null}
            </span>
          }
          description={summary.description}
          control={
            <SettingsSwitch
              checked={settings.enabled}
              aria-label={gt`Enable SidePulse`}
              onCheckedChange={(checked) => void updateSidePulseSettings({ enabled: checked })}
            />
          }
        />
        <SettingsRow
          {...searchableSetting("sidepulse-brightness")}
          description={gt`Adjusts the brightness of every SidePulse animation`}
          aria-disabled={!settings.enabled || undefined}
          control={
            <BrightnessSlider
              id="sidepulse-brightness-slider"
              brightness={settings.brightness}
              disabled={!settings.enabled}
              onCommit={(brightness) => void updateSidePulseSettings({ brightness })}
            />
          }
        />
        {isMacHost ? <SidePulseEjectGuardRow bridge={bridge} /> : null}
      </SettingsSection>
      <SettingsSection id="sidepulse-lights" title={gt`Lights`}>
        {LIGHTS.map((light) => (
          <SidePulseLightRow
            key={light.state}
            light={light}
            settings={settings}
            showing={showing === light.state}
            bridge={bridge}
          />
        ))}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
