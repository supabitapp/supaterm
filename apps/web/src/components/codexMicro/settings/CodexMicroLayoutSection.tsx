import {
  CODEX_MICRO_AGENT_KEYS,
  type CodexMicroCustomAgentKeys,
  type CodexMicroDeviceState,
  type CodexMicroLayout,
} from "@supaterm/contracts/codexMicro";
import type { ClientSettings } from "@supaterm/contracts/settings";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import * as Equal from "effect/Equal";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useClientSettings } from "../../../hooks/useSettings";
import { useThreadShells } from "../../../state/entities";
import { useCodexMicroSlots } from "../codexMicroStore";
import { updateCodexMicroSettings } from "../updateCodexMicroSettings";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";
import { scrollToSettingsTarget, SettingsSection } from "../../settings/settingsLayout";
import { searchableSetting, useSearchableSetting } from "../../settings/settingsSearch";
import { CodexMicroAgentKeyDialog } from "./CodexMicroAgentKeyDialog";
import { CodexMicroKeyboard } from "./CodexMicroKeyboard";
import { CodexMicroKeycapDialog } from "./CodexMicroKeycapDialog";
import { CodexMicroKnobDialog } from "./CodexMicroKnobDialog";
import {
  codexMicroAgentKeyView,
  codexMicroEncoderModeOption,
  codexMicroStatusLights,
  isCodexMicroAgentKey,
  resetCodexMicroLayout,
  type CodexMicroKeyId,
} from "./CodexMicroSettings.logic";
import { CodexMicroStickDialog } from "./CodexMicroStickDialog";
import { useCodexMicroPressedKey } from "./useCodexMicroPressedKey";

const selectLayoutSettings = (settings: ClientSettings) => ({
  enabled: settings.codexMicro.enabled,
  layout: settings.codexMicro.layout,
  agentSource: settings.codexMicro.agentSource,
  customAgentKeys: settings.codexMicro.customAgentKeys,
});

const AGENT_KEYS_SETTING_ID = searchableSetting("codex-micro-agent-keys").id;

function KeyEditor({
  editing,
  layout,
  customAgentKeys,
  onLayoutChange,
  onCustomAgentKeysChange,
  onClose,
}: {
  editing: CodexMicroKeyId;
  layout: CodexMicroLayout;
  customAgentKeys: CodexMicroCustomAgentKeys;
  onLayoutChange: (layout: CodexMicroLayout) => void;
  onCustomAgentKeysChange: (customAgentKeys: CodexMicroCustomAgentKeys) => void;
  onClose: () => void;
}) {
  if (editing === "stick") {
    return <CodexMicroStickDialog layout={layout} onChange={onLayoutChange} onClose={onClose} />;
  }
  if (editing === "knob") {
    return <CodexMicroKnobDialog layout={layout} onChange={onLayoutChange} onClose={onClose} />;
  }
  if (isCodexMicroAgentKey(editing)) {
    return (
      <CodexMicroAgentKeyDialog
        agentKey={editing}
        assignment={customAgentKeys[editing]}
        onChange={(assignment) =>
          onCustomAgentKeysChange({ ...customAgentKeys, [editing]: assignment })
        }
        onClose={onClose}
      />
    );
  }
  return (
    <CodexMicroKeycapDialog
      slot={editing}
      layout={layout}
      onSave={onLayoutChange}
      onClose={onClose}
    />
  );
}

export function CodexMicroLayoutSection({ state }: { state: CodexMicroDeviceState | null }) {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const settings = useClientSettings(selectLayoutSettings);
  const slots = useCodexMicroSlots();
  const pressedKey = useCodexMicroPressedKey(settings.layout.separateMicrophoneKeys);
  const customAssignments = settings.agentSource === "custom";
  const threads = useThreadShells(customAssignments);
  const [editing, setEditing] = useState<CodexMicroKeyId | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  const threadTitles = new Map(
    threads.map((thread) => [
      scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id }),
      thread.title,
    ]),
  );
  const agentKeys = CODEX_MICRO_AGENT_KEYS.map((key) =>
    codexMicroAgentKeyView(
      key,
      slots.find((slot) => slot.key === key) ?? null,
      customAssignments ? settings.customAgentKeys[key] : undefined,
      threadTitles,
      m,
    ),
  );
  const resetLayout = resetCodexMicroLayout(settings.layout);
  const layoutIsDefault = Equal.equals(resetLayout, settings.layout);
  const saveLayout = (layout: CodexMicroLayout) => {
    void updateCodexMicroSettings({ layout });
  };

  const select = (key: CodexMicroKeyId) => {
    if (isCodexMicroAgentKey(key) && !customAssignments) {
      scrollToSettingsTarget(AGENT_KEYS_SETTING_ID);
      return;
    }
    setEditing(key);
  };

  return (
    <SettingsSection
      {...searchableSetting("codex-micro-layout")}
      headerAction={
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={layoutIsDefault}
          onClick={() => setResetOpen(true)}
        >
          <T>Reset layout</T>
        </Button>
      }
    >
      <div className="flex justify-center p-4">
        <CodexMicroKeyboard
          layout={settings.layout}
          agentKeys={agentKeys}
          agentKeyHint={
            customAssignments ? undefined : gt`Change what agent keys follow in Options`
          }
          knobLabel={m(codexMicroEncoderModeOption(settings.layout.encoderMode).label)}
          lights={codexMicroStatusLights(settings.enabled, state, m)}
          pressedKey={pressedKey}
          onSelect={select}
        />
      </div>
      {editing === null ? null : (
        <KeyEditor
          editing={editing}
          layout={settings.layout}
          customAgentKeys={settings.customAgentKeys}
          onLayoutChange={saveLayout}
          onCustomAgentKeysChange={(customAgentKeys) =>
            void updateCodexMicroSettings({ customAgentKeys })
          }
          onClose={() => setEditing(null)}
        />
      )}
      <AlertDialog open={resetOpen} onOpenChange={setResetOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Reset keyboard layout?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Command keys, the analog stick, and the knob go back to their defaults. Agent keys
                and their custom assignments stay as they are.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              onClick={() => {
                saveLayout(resetLayout);
                setResetOpen(false);
              }}
            >
              <T>Reset layout</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsSection>
  );
}
