import { useAtomValue } from "@effect/atom-react";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts";
import { fileBasename } from "@supaterm/shared/path";
import { CheckIcon, ChevronDownIcon, FolderIcon, LayersIcon } from "@supaterm/icons";
import { Fragment, useState, type ReactNode } from "react";
import { T, useGT } from "gt-react";

import {
  handleHighlightedPinKeyDown,
  isPinnedSectionBoundary,
  useSetEnvironmentPinned,
} from "../../hooks/useEnvironmentPin";
import { useOrderWhileOpen } from "../../hooks/useOrderWhileOpen";
import { shortcutLabelForCommand } from "../../keybindings";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import type { EnvironmentPresentation } from "../../state/environments";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProjectFavicon } from "../ProjectFavicon";
import { ProjectPinButton } from "../ProjectPinButton";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { PickerRowContent } from "../ui/picker-row-content";
import type { ResolvedSettingsScope, SettingsScopeSearch } from "./settingsScope";
import {
  ALL_CHECKOUTS_VALUE,
  ALL_ENVIRONMENTS_VALUE,
  ALL_PROJECTS_VALUE,
  environmentAxisValue,
  projectAxisValue,
  projectScopeMenuGroups,
  selectCheckoutAxis,
  selectEnvironmentAxis,
  selectProjectAxis,
  settingsScopeCheckoutChoices,
  settingsScopeCheckoutLabel,
  settingsScopeEnvironmentAddress,
  settingsScopeEnvironmentLabel,
  settingsScopeEnvironmentLabels,
  settingsScopeProjectMachines,
} from "./settingsScopeAxis";

interface ScopeSentenceProps {
  readonly lead: string;
  readonly presentation?: "sentence" | "filters";
  readonly value: SettingsScopeSearch;
  /** `value` resolved against `groups` and `environments`. */
  readonly scope: ResolvedSettingsScope;
  readonly groups: readonly SidebarProjectSnapshot[];
  readonly environments: readonly EnvironmentPresentation[];
  /** Drops "All environments" for pages that always target one environment. */
  readonly singleEnvironment?: boolean;
  readonly onChange: (next: SettingsScopeSearch) => void;
}

type ScopeMenuProps = Omit<ScopeSentenceProps, "lead">;

/** "<lead> <project> across <environment>", with a picker for each axis. */
export function ScopeSentence({ lead, ...props }: ScopeSentenceProps) {
  const gt = useGT();
  if (props.presentation === "filters") {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label={lead}>
        <ProjectScopeMenu {...props} />
        <EnvironmentScopeMenu {...props} />
      </div>
    );
  }
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 px-3 text-sm text-muted-foreground sm:px-4">
      {/* Each connective stays with its picker so a wrap never strands "on". */}
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="shrink-0">{lead}</span>
        <ProjectScopeMenu {...props} />
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="shrink-0">
          {/* A legacy checkout link names one environment without `machine`. */}
          {props.value.machine || props.scope.kind === "checkout"
            ? gt({ context: "settings scope sentence: <project> on <environment>" })`on`
            : gt({ context: "settings scope sentence: <project> across <environments>" })`across`}
        </span>
        <EnvironmentScopeMenu {...props} />
      </span>
      <CheckoutScopeMenu {...props} />
    </p>
  );
}

interface ScopeOption {
  value: string;
  label: string;
  secondary?: string;
  icon?: ReactNode;
  offline?: boolean;
  pin?: {
    readonly name: string;
    readonly pinned: boolean;
    readonly onToggle: () => void;
  };
}

function ScopeOptionLabel({
  option,
  pinShortcutLabel,
}: {
  option: ScopeOption;
  pinShortcutLabel: string | null;
}) {
  return (
    <>
      <PickerRowContent
        icon={option.icon}
        title={<span className="truncate">{option.label}</span>}
        description={
          option.secondary ? (
            <span className="flex text-xs text-muted-foreground">
              <MiddleTruncate value={option.secondary} />
            </span>
          ) : null
        }
      />
      {option.offline ? (
        <span className="shrink-0 text-xs text-muted-foreground">
          <T>Offline</T>
        </span>
      ) : null}
      {option.pin ? (
        <ProjectPinButton
          name={option.pin.name}
          pinned={option.pin.pinned}
          shortcutLabel={pinShortcutLabel}
          onToggle={option.pin.onToggle}
        />
      ) : null}
    </>
  );
}

function ScopeMenu({
  ariaLabel,
  icon,
  label,
  value,
  options,
  allOption,
  searchLabel,
  onChange,
  presentation,
}: {
  ariaLabel: string;
  icon: ReactNode;
  label: string;
  value: string;
  options: ScopeOption[];
  allOption: ScopeOption | null;
  searchLabel: string;
  onChange: (next: string) => void;
  presentation?: ScopeSentenceProps["presentation"];
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const pinShortcutLabel = shortcutLabelForCommand(keybindings, "thread.pin");
  const orderedOptions = useOrderWhileOpen(options, (option) => option.value, open);
  const Trigger = orderedOptions.length > 6 ? ComboboxTrigger : MenuTrigger;
  const trigger = (
    <Trigger
      aria-label={`${ariaLabel}: ${label}`}
      render={<Button variant="outline" size={presentation === "filters" ? "default" : "sm"} />}
      className="min-w-0 max-w-[min(100%,18rem)]"
    >
      {icon}
      <span className="min-w-0 truncate">{label}</span>
      <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground opacity-70" />
    </Trigger>
  );
  const choices = allOption ? [allOption, ...orderedOptions] : orderedOptions;
  if (orderedOptions.length > 6) {
    const needle = query.trim().normalize("NFD").toLowerCase();
    const filteredItems = choices.filter((option) =>
      `${option.label} ${option.secondary ?? ""} ${option.value}`
        .normalize("NFD")
        .toLowerCase()
        .includes(needle),
    );
    return (
      <Combobox
        items={choices}
        filteredItems={filteredItems}
        filter={null}
        autoHighlight
        open={open}
        itemToStringLabel={(option) => option.label}
        isItemEqualToValue={(a, b) => a.value === b.value}
        value={choices.find((option) => option.value === value) ?? null}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) setQuery("");
        }}
        onValueChange={(option) => {
          if (option) onChange(option.value);
        }}
      >
        {trigger}
        <ComboboxPopup
          align="start"
          className="w-80"
          onKeyDown={(event) =>
            handleHighlightedPinKeyDown(
              event,
              keybindings,
              orderedOptions,
              (option) => option.value,
              (option) => option.pin?.onToggle(),
            )
          }
        >
          <ComboboxSearchInput
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ComboboxEmpty>
            <T>No matches found.</T>
          </ComboboxEmpty>
          <ComboboxList>
            {(option: ScopeOption) => {
              const optionIndex =
                needle.length === 0
                  ? orderedOptions.findIndex((candidate) => candidate.value === option.value)
                  : -1;
              const showPinnedBreak =
                optionIndex > 0 &&
                isPinnedSectionBoundary(
                  orderedOptions,
                  optionIndex,
                  (candidate) => candidate.pin?.pinned === true,
                );
              return (
                <Fragment key={option.value}>
                  {showPinnedBreak ? (
                    <div aria-hidden="true" className="mx-2 my-1 h-px bg-border" />
                  ) : null}
                  <ComboboxItem
                    value={option}
                    data-pin-item-id={option.pin ? option.value : undefined}
                  >
                    <ScopeOptionLabel option={option} pinShortcutLabel={pinShortcutLabel} />
                    {option.value === value ? (
                      <CheckIcon aria-hidden className="size-3.5 shrink-0" />
                    ) : null}
                  </ComboboxItem>
                </Fragment>
              );
            }}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
    );
  }
  return (
    <Menu open={open} onOpenChange={setOpen}>
      {trigger}
      <MenuPopup
        align="start"
        onKeyDown={(event) =>
          handleHighlightedPinKeyDown(
            event,
            keybindings,
            orderedOptions,
            (option) => option.value,
            (option) => option.pin?.onToggle(),
          )
        }
      >
        <div className="w-72 max-w-full">
          <MenuRadioGroup
            value={value}
            onValueChange={(next) => {
              if (typeof next === "string") onChange(next);
            }}
          >
            {choices.map((option, index) => {
              const optionIndex = allOption ? index - 1 : index;
              const showPinnedBreak =
                optionIndex > 0 &&
                isPinnedSectionBoundary(
                  orderedOptions,
                  optionIndex,
                  (candidate) => candidate.pin?.pinned === true,
                );
              return (
                <Fragment key={option.value}>
                  {showPinnedBreak ? <MenuSeparator /> : null}
                  <MenuRadioItem
                    value={option.value}
                    data-pin-item-id={option.pin ? option.value : undefined}
                    closeOnClick
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <ScopeOptionLabel option={option} pinShortcutLabel={pinShortcutLabel} />
                      <MenuRadioItemIndicator />
                    </span>
                  </MenuRadioItem>
                  {index === 0 && allOption ? <MenuSeparator /> : null}
                </Fragment>
              );
            })}
          </MenuRadioGroup>
        </div>
      </MenuPopup>
    </Menu>
  );
}

function EnvironmentScopeMenu({
  value,
  groups,
  scope,
  environments,
  onChange,
  singleEnvironment = false,
  presentation,
}: ScopeMenuProps) {
  const gt = useGT();
  const setEnvironmentPinned = useSetEnvironmentPinned();
  const environmentValue = environmentAxisValue(
    value,
    scope.kind === "checkout" ? scope.environmentId : null,
  );
  const selected = environments.find(
    (environment) => environment.environmentId === environmentValue,
  );
  const project = groups.find((group) => group.projectKey === value.project);
  const memberEnvironmentIds = project
    ? new Set(project.memberProjects.map((member) => member.environmentId))
    : null;
  const options = memberEnvironmentIds
    ? environments.filter((environment) => memberEnvironmentIds.has(environment.environmentId))
    : environments;
  return (
    <ScopeMenu
      ariaLabel={gt`Environment scope`}
      presentation={presentation}
      icon={
        selected ? (
          <EnvironmentMachineIcon
            aria-hidden
            kind={resolveEnvironmentMachineKind(selected.serverConfig)}
            className="size-3.5 shrink-0"
          />
        ) : presentation === "filters" ? (
          <LayersIcon aria-hidden className="size-3.5 shrink-0" />
        ) : null
      }
      label={
        selected
          ? settingsScopeEnvironmentLabel(selected, environments)
          : environmentValue !== ALL_ENVIRONMENTS_VALUE
            ? gt`Unavailable environment`
            : singleEnvironment
              ? gt`No environments`
              : gt`All environments`
      }
      value={environmentValue}
      onChange={(next) => onChange(selectEnvironmentAxis(value, next))}
      searchLabel={gt`Search environments`}
      allOption={
        singleEnvironment
          ? null
          : {
              value: ALL_ENVIRONMENTS_VALUE,
              label: gt`All environments`,
              icon: <LayersIcon aria-hidden className="size-3.5 shrink-0" />,
            }
      }
      options={options.map((environment) => {
        const { primary, secondary } = settingsScopeEnvironmentLabels(environment, environments);
        return {
          value: environment.environmentId,
          label: primary,
          secondary:
            environments.length <= 1
              ? ""
              : secondary || settingsScopeEnvironmentAddress(environment),
          icon: (
            <EnvironmentMachineIcon
              aria-hidden
              kind={resolveEnvironmentMachineKind(environment.serverConfig)}
              className="size-3.5 shrink-0"
            />
          ),
          offline: environment.connection.phase !== "connected",
          pin: {
            name: primary,
            pinned: environment.pinned,
            onToggle: () => setEnvironmentPinned(environment.environmentId, !environment.pinned),
          },
        };
      })}
    />
  );
}

function CheckoutScopeMenu({ value, groups, onChange }: ScopeMenuProps) {
  const gt = useGT();
  const group = groups.find((candidate) => candidate.projectKey === value.project);
  const checkouts = group ? settingsScopeCheckoutChoices(group, value) : [];
  if (checkouts.length === 0) return null;
  const selected = checkouts.find((member) => member.physicalProjectKey === value.checkout);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className="shrink-0">
        {gt({ context: "settings scope sentence: <environment> in <checkout>" })`in`}
      </span>
      <ScopeMenu
        ariaLabel={gt`Checkout scope`}
        icon={<FolderIcon aria-hidden className="size-3.5 shrink-0" />}
        label={
          selected
            ? settingsScopeCheckoutLabel(selected, checkouts)
            : value.checkout
              ? gt`Unavailable checkout`
              : gt`All checkouts`
        }
        value={value.checkout ?? ALL_CHECKOUTS_VALUE}
        onChange={(next) =>
          onChange(
            selectCheckoutAxis(
              value,
              checkouts.find((member) => member.physicalProjectKey === next) ?? null,
            ),
          )
        }
        searchLabel={gt`Search checkouts`}
        allOption={{ value: ALL_CHECKOUTS_VALUE, label: gt`All checkouts` }}
        options={checkouts.map((member) => ({
          value: member.physicalProjectKey,
          label: fileBasename(member.workspaceRoot),
          secondary: member.workspaceRoot,
        }))}
      />
    </span>
  );
}

function ProjectScopeMenu({ value, groups, environments, onChange, presentation }: ScopeMenuProps) {
  const gt = useGT();
  const selected = groups.find((group) => group.projectKey === value.project);
  const projects = projectScopeMenuGroups(groups, value).map((group) => ({
    group,
    machines: settingsScopeProjectMachines(group, environments, true).join(", "),
  }));
  return (
    <ScopeMenu
      ariaLabel={gt`Project scope`}
      presentation={presentation}
      icon={
        selected ? (
          <ProjectFavicon project={selected} className="size-3.5 shrink-0" />
        ) : presentation === "filters" ? (
          <FolderIcon aria-hidden className="size-3.5 shrink-0" />
        ) : null
      }
      label={selected?.displayName ?? (value.project ? gt`Unavailable project` : gt`All projects`)}
      value={projectAxisValue(value)}
      onChange={(next) => onChange(selectProjectAxis(value, next))}
      searchLabel={gt`Search projects`}
      allOption={{ value: ALL_PROJECTS_VALUE, label: gt`All projects` }}
      options={projects.map(({ group, machines }) => {
        const sameName = projects.filter(
          (other) =>
            other.group.projectKey !== group.projectKey &&
            other.group.displayName === group.displayName,
        );
        const location =
          sameName.length === 0
            ? environments.length > 1
              ? group.workspaceRoot
              : ""
            : sameName.some((other) => other.machines === machines)
              ? `${machines} · ${group.workspaceRoot}`
              : machines;
        return {
          value: group.projectKey,
          label: group.displayName,
          secondary: group.archived
            ? [gt({ context: "project state" })`Archived`, location].filter(Boolean).join(" · ")
            : location,
          icon: <ProjectFavicon project={group} className="size-3.5 shrink-0" />,
        };
      })}
    />
  );
}
