import type { ProjectIdentity } from "@supaterm/shared/projectIdentity";
import { ProjectMonogram } from "../ProjectMonogram";
import {
  isProjectSymbolIcon,
  type ProjectIconColor,
  type ProjectIconOverride,
} from "@supaterm/contracts/project";
import { useState, type ReactNode } from "react";
import {
  filterProjectIcons,
  firstEmoji,
  isValidProjectMonogram,
  PROJECT_EMOJIS,
  PROJECT_ICON_COLORS,
  projectIconColorClassName,
} from "../../projectIconOptions";
import { cn } from "~/lib/utils";
import { NodeIcon } from "@supaterm/icons";
import { DEFAULT_PROJECT_ICON, resolveProjectIcon } from "@supaterm/icons/project";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { T, useGT, useMessages } from "gt-react";

type PickerMode = "icon" | "emoji" | "monogram";

export interface ProjectIconDraft {
  readonly mode: PickerMode;
  readonly iconName: string;
  readonly color: ProjectIconColor;
  readonly letters: string;
  readonly emoji: string;
}

function initialIconName(current: ProjectIconOverride | null | undefined): string {
  return current && isProjectSymbolIcon(current)
    ? resolveProjectIcon(current).name
    : DEFAULT_PROJECT_ICON.name;
}

export function initialProjectIconDraft(
  current: ProjectIconOverride | null | undefined,
  automatic: ProjectIdentity,
): ProjectIconDraft {
  return {
    mode: current?.kind === "emoji" || current?.kind === "monogram" ? current.kind : "icon",
    iconName: initialIconName(current),
    color: current && current.kind !== "emoji" ? current.color : automatic.color,
    letters: current?.kind === "monogram" ? current.text : automatic.monogram,
    emoji: current?.kind === "emoji" ? current.emoji : "💻",
  };
}

/**
 * Null when the monogram letters or the emoji are not valid yet. Saving without picking another
 * icon keeps `current`'s name, so recoloring an icon the picker no longer offers does not replace
 * it with the default.
 */
export function projectIconFromDraft(
  draft: ProjectIconDraft,
  current: ProjectIconOverride | null | undefined,
): ProjectIconOverride | null {
  if (draft.mode === "icon") {
    return current && isProjectSymbolIcon(current) && draft.iconName === initialIconName(current)
      ? { ...current, color: draft.color }
      : { kind: "icon", name: draft.iconName, color: draft.color };
  }
  if (draft.mode === "emoji") {
    const emoji = firstEmoji(draft.emoji);
    return emoji ? { kind: "emoji", emoji } : null;
  }
  const text = draft.letters.normalize("NFKC").trim().toUpperCase();
  return isValidProjectMonogram(text) ? { kind: "monogram", text, color: draft.color } : null;
}

function iconLabel(name: string): string {
  return name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * The icon, emoji, and monogram picker. It is controlled, so a dialog can embed it and save the
 * draft with its other fields; `preview` shows the result where it will render.
 */
export function ProjectIconPicker({
  draft,
  automatic,
  onDraftChange,
  preview,
  onSave,
}: {
  readonly draft: ProjectIconDraft;
  readonly automatic: ProjectIdentity;
  readonly onDraftChange: (draft: ProjectIconDraft) => void;
  readonly preview?: ReactNode;
  readonly onSave?: () => void;
}) {
  const enterKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!onSave || event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229)
      return;
    event.preventDefault();
    onSave();
  };
  const gt = useGT();
  const m = useMessages();
  const [query, setQuery] = useState("");
  const listedEmoji = (emoji: string) => PROJECT_EMOJIS.some((option) => option.emoji === emoji);
  const [customEmoji, setCustomEmoji] = useState(listedEmoji(draft.emoji) ? "" : draft.emoji);
  // Emptying the custom emoji box falls back to the grid pick.
  const [pickedEmoji, setPickedEmoji] = useState(listedEmoji(draft.emoji) ? draft.emoji : "");

  const icons = filterProjectIcons(query);
  const selectedColorClassName = projectIconColorClassName(draft.color);
  const monogram = draft.letters.normalize("NFKC").trim().toUpperCase();
  const validMonogram = isValidProjectMonogram(monogram);
  const invalidCustomEmoji = customEmoji.trim() !== "" && firstEmoji(customEmoji) === null;

  return (
    <>
      {preview}
      <ToggleGroup
        aria-label={gt`Icon type`}
        variant="segmented"
        value={[draft.mode]}
        onValueChange={(next) => {
          const mode = next[0];
          if (mode === "icon" || mode === "emoji" || mode === "monogram") {
            onDraftChange({ ...draft, mode });
          }
        }}
      >
        <Toggle value="icon">
          <T>Icons</T>
        </Toggle>
        <Toggle value="emoji">
          <T>Emoji</T>
        </Toggle>
        <Toggle value="monogram">
          <T>Monogram</T>
        </Toggle>
      </ToggleGroup>

      {/* One height for every mode keeps the centered dialog and its mode toggle still. */}
      <div className="flex h-100 flex-col gap-4">
        {draft.mode !== "emoji" ? (
          <div>
            <div className="mb-2 text-xs font-medium text-muted-foreground">
              <T>Color</T>
            </div>
            <div
              className="-ms-1 grid w-fit grid-cols-9 gap-1.5"
              role="group"
              aria-label={gt`Icon color`}
            >
              {PROJECT_ICON_COLORS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-label={m(option.label)}
                  aria-pressed={draft.color === option.value}
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full border border-transparent outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    draft.color === option.value && "border-foreground/64",
                  )}
                  onClick={() => onDraftChange({ ...draft, color: option.value })}
                >
                  <span className={cn("size-4 rounded-full", option.swatchClassName)} />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {draft.mode === "icon" ? (
          <>
            {/* Native search inputs clear on Escape even during IME composition. */}
            <Input
              type="text"
              role="searchbox"
              value={query}
              aria-label={gt`Search icons`}
              placeholder={gt`Search icons`}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  return;
                }
                if (
                  event.key !== "Escape" ||
                  event.nativeEvent.isComposing ||
                  event.keyCode === 229
                )
                  return;
                if (!query && !event.repeat) return;
                event.stopPropagation();
                setQuery("");
              }}
            />
            {/* The wrapper sizes the list because ScrollArea's own `size-full` beats a height class. */}
            <div className="min-h-0 flex-1">
              <ScrollArea scrollFade>
                {icons.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    <T>No icons found.</T>
                  </p>
                ) : (
                  <div className="grid grid-cols-8 gap-1 p-0.5 sm:grid-cols-10">
                    {icons.map((icon) => (
                      <button
                        key={icon.name}
                        type="button"
                        aria-label={iconLabel(icon.name)}
                        aria-pressed={draft.iconName === icon.name}
                        className={cn(
                          "flex aspect-square items-center justify-center rounded-md border border-transparent outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-solid forced-colors:aria-pressed:-outline-offset-2 forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-dashed forced-colors:focus-visible:-outline-offset-2 forced-colors:aria-pressed:focus-visible:outline-4 forced-colors:aria-pressed:focus-visible:outline-double forced-colors:aria-pressed:focus-visible:-outline-offset-4",
                          draft.iconName === icon.name && "border-border bg-accent",
                          selectedColorClassName,
                        )}
                        onClick={() => onDraftChange({ ...draft, iconName: icon.name })}
                      >
                        <NodeIcon node={icon.node} className="size-5" />
                      </button>
                    ))}
                  </div>
                )}
              </ScrollArea>
            </div>
          </>
        ) : draft.mode === "monogram" ? (
          <div className="flex items-center gap-4 py-2">
            <ProjectMonogram
              text={validMonogram ? monogram : automatic.monogram}
              color={draft.color}
              className="size-12"
            />
            <div className="flex-1 space-y-2">
              <label htmlFor="project-monogram" className="text-sm font-medium">
                <T>Letters</T>
              </label>
              <Input
                id="project-monogram"
                onKeyDown={enterKeyDown}
                value={draft.letters}
                onChange={(event) =>
                  onDraftChange({ ...draft, letters: event.currentTarget.value })
                }
                aria-describedby="project-monogram-hint"
                aria-invalid={!validMonogram}
                autoComplete="off"
              />
              <p id="project-monogram-hint" className="text-xs text-muted-foreground">
                <T>One or two letters or numbers.</T>
              </p>
            </div>
          </div>
        ) : (
          <>
            <div>
              <ScrollArea scrollFade className="max-h-64">
                <div className="grid grid-cols-8 gap-1 p-0.5 sm:grid-cols-10">
                  {PROJECT_EMOJIS.map((option) => (
                    <button
                      key={option.emoji}
                      type="button"
                      aria-label={m(option.label)}
                      aria-pressed={draft.emoji === option.emoji}
                      className={cn(
                        "flex aspect-square items-center justify-center rounded-md border border-transparent text-xl outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-solid forced-colors:aria-pressed:-outline-offset-2 forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-dashed forced-colors:focus-visible:-outline-offset-2 forced-colors:aria-pressed:focus-visible:outline-4 forced-colors:aria-pressed:focus-visible:outline-double forced-colors:aria-pressed:focus-visible:-outline-offset-4",
                        draft.emoji === option.emoji && "border-border bg-accent",
                      )}
                      onClick={() => {
                        setCustomEmoji("");
                        setPickedEmoji(option.emoji);
                        onDraftChange({ ...draft, emoji: option.emoji });
                      }}
                    >
                      {option.emoji}
                    </button>
                  ))}
                </div>
              </ScrollArea>
            </div>
            <div>
              <div className="mb-2 text-xs font-medium text-muted-foreground">
                <T>Or paste any emoji</T>
              </div>
              <Input
                value={customEmoji}
                onKeyDown={enterKeyDown}
                aria-label={gt`Custom emoji`}
                placeholder={gt`Paste an emoji`}
                aria-invalid={invalidCustomEmoji}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setCustomEmoji(value);
                  onDraftChange({
                    ...draft,
                    emoji: value.trim() ? (firstEmoji(value) ?? value) : pickedEmoji,
                  });
                }}
              />
            </div>
          </>
        )}
      </div>
    </>
  );
}

export function ProjectIconPickerDialog({
  current,
  automatic,
  open,
  onOpenChange,
  onSelect,
}: {
  readonly current: ProjectIconOverride | null;
  readonly automatic: ProjectIdentity;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSelect: (icon: ProjectIconOverride) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="w-full sm:w-[32rem]">
        {/* The popup mounts per open, so the draft below starts from `current` each time. */}
        <ProjectIconPickerBody
          current={current}
          automatic={automatic}
          onClose={() => onOpenChange(false)}
          onSelect={onSelect}
        />
      </DialogPopup>
    </Dialog>
  );
}

function ProjectIconPickerBody({
  current,
  automatic,
  onClose,
  onSelect,
}: {
  readonly current: ProjectIconOverride | null;
  readonly automatic: ProjectIdentity;
  readonly onClose: () => void;
  readonly onSelect: (icon: ProjectIconOverride) => void;
}) {
  const [draft, setDraft] = useState(() => initialProjectIconDraft(current, automatic));
  const icon = projectIconFromDraft(draft, current);
  const save = () => {
    if (!icon) return;
    onSelect(icon);
    onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Choose project icon</T>
        </DialogTitle>
        <DialogDescription>
          <T>Choose an icon, emoji, or monogram.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="flex min-h-0 flex-col">
        <ProjectIconPicker
          draft={draft}
          automatic={automatic}
          onDraftChange={setDraft}
          onSave={save}
        />
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button onClick={save} disabled={!icon}>
          <T>Save icon</T>
        </Button>
      </DialogFooter>
    </>
  );
}
