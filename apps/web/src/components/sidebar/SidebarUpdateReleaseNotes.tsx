import type { DesktopBridge, DesktopUpdateState } from "@supaterm/contracts/ipc";
import { ChevronRightIcon, ExternalLinkIcon, FileTextIcon } from "@supaterm/icons";

import {
  getDesktopUpdateCardTitle,
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateReleaseHistoryUrl,
  getDesktopUpdateReleasesBehindLabel,
  getDesktopUpdateReleaseUrl,
} from "../desktopUpdate.logic";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { cn } from "../../lib/utils";
import { formatRelativeTimeLabel } from "@supaterm/client-runtime/relative-time";
import { openDesktopUpdateReleaseNotes } from "../desktopUpdate.toast";
import { msg, T, useGT, useMessages, plural, part } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";
import type { ReactNode } from "react";

type DesktopUpdateShell = Pick<DesktopBridge, "openExternal">;

function keyReleaseNoteItems(items: ReadonlyArray<string>) {
  const occurrences = new Map<string, number>();
  return items.map((item) => {
    const occurrence = occurrences.get(item) ?? 0;
    occurrences.set(item, occurrence + 1);
    return { item, key: JSON.stringify([item, occurrence]) };
  });
}

/** Feed times read "3h ago"; build days from a prerelease version read "today" or "2d ago". */
function formatReleaseAge(releasedAt: string, resolve: MessageResolver): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(releasedAt);
  if (!day) return formatRelativeTimeLabel(releasedAt, resolve);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.round(
    (today - Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]))) / 86_400_000,
  );
  return days <= 0 ? resolve(msg("today")) : resolve(msg`${{ days }}d ago`);
}

function ReleaseLink({
  children,
  releaseUrl,
  shell,
  description,
}: {
  readonly description?: string;
  readonly children: string;
  readonly releaseUrl: string;
  readonly shell: DesktopUpdateShell | undefined;
}) {
  return (
    <a
      className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-sm text-xs leading-5 text-muted-foreground underline-offset-2 outline-none transition-colors hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      aria-description={description}
      href={releaseUrl}
      onClick={(event) => {
        event.preventDefault();
        void openDesktopUpdateReleaseNotes(shell, releaseUrl);
      }}
    >
      <span className="wrap-anywhere">{children}</span>
      <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />
    </a>
  );
}

interface ReleaseNotesProps {
  readonly shell: DesktopUpdateShell | undefined;
  readonly state: DesktopUpdateState;
}

export function UpdateReleaseNotesDisclosure({ shell, state }: ReleaseNotesProps) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-start text-sm font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11">
        <FileTextIcon
          className="size-4.5 shrink-0 text-icon-muted max-[360px]:hidden"
          aria-hidden
        />
        <span className="me-auto">
          <T>What's changed</T>
        </span>
        {state.releasesBehind ? (
          <span className="text-end text-xs font-normal text-muted-foreground tabular-nums">
            {getDesktopUpdateReleasesBehindLabel(state.releasesBehind, messages)}
          </span>
        ) : null}
        <ChevronRightIcon
          className="size-4 shrink-0 text-icon-muted transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none rtl:-scale-x-100"
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsiblePanel animate={false}>
        <section aria-label={gt`Update release notes`} className="px-2 pt-3 pb-1">
          <ReleaseHistory shell={shell} state={state} timeline />
        </section>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function SidebarUpdateReleaseNotes({
  embedded = false,
  footer,
  shell,
  state,
}: ReleaseNotesProps & { readonly embedded?: boolean; readonly footer?: ReactNode }) {
  const messages = useMessages();
  const version = getDesktopUpdateDownloadedVersion(state);
  const hasCurrentNote = state.releaseNotes.some((note) => note.version === version);

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col text-left text-pretty",
        !embedded &&
          "max-h-[calc(var(--available-height)-0.5rem)] w-fit max-w-[min(24rem,calc(100vw-2rem))]",
      )}
    >
      <div className={cn("shrink-0", !embedded && "px-1 pt-1.5")}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <div className="text-sm leading-5 font-medium">
            {getDesktopUpdateCardTitle(state, messages)}
          </div>
          {state.releasesBehind ? (
            <div className="text-xs leading-4 text-muted-foreground tabular-nums">
              {getDesktopUpdateReleasesBehindLabel(state.releasesBehind, messages)}
            </div>
          ) : null}
        </div>
        {version && !hasCurrentNote ? (
          <div className="mt-0.5 wrap-anywhere text-xs text-muted-foreground">{version}</div>
        ) : null}
      </div>
      <div
        className={cn(
          "pt-2.5 pb-1.5",
          !embedded && "min-h-0 max-h-[min(28rem,calc(100vh-6rem))] overflow-y-auto px-1",
        )}
      >
        <ReleaseHistory shell={shell} state={state} />
      </div>
      {footer ? <div className="flex shrink-0 justify-end px-1 pb-1">{footer}</div> : null}
    </div>
  );
}

function ReleaseHistory({
  shell,
  state,
  timeline = false,
}: ReleaseNotesProps & { readonly timeline?: boolean }) {
  const gt = useGT();
  const messages = useMessages();
  const version = getDesktopUpdateDownloadedVersion(state);
  return (
    <>
      {state.releaseNotes.map((releaseNote, index) => {
        const releaseUrl = getDesktopUpdateReleaseUrl(releaseNote.version);
        const omittedItemCount = Math.max(0, releaseNote.totalItems - releaseNote.items.length);
        const hasIntro = releaseNote.intro !== undefined;
        const age = releaseNote.releasedAt
          ? formatReleaseAge(releaseNote.releasedAt, messages)
          : null;
        const current = releaseNote.version === version;
        return (
          <section
            key={releaseNote.version}
            className={timeline ? "relative ms-2 ps-4.5 pb-4 last-of-type:pb-0" : "not-first:mt-4"}
          >
            <h3 className="mb-1 flex items-baseline justify-between gap-2 text-xs leading-5 font-medium">
              {timeline ? (
                <>
                  {index < state.releaseNotes.length - 1 ? (
                    <span aria-hidden className="absolute start-0 top-2.5 -bottom-2.5 border-s" />
                  ) : null}
                  <span
                    aria-hidden
                    className={cn(
                      "absolute -start-0.75 top-1.75 size-1.5 rounded-full",
                      current ? "bg-foreground" : "bg-muted-foreground",
                    )}
                  />
                </>
              ) : null}
              {releaseUrl ? (
                <ReleaseLink
                  releaseUrl={releaseUrl}
                  shell={shell}
                  description={gt`View release on GitHub`}
                >
                  {releaseNote.version}
                </ReleaseLink>
              ) : (
                <span className="wrap-anywhere">{releaseNote.version}</span>
              )}
              {age ? (
                <span className="shrink-0 font-normal text-muted-foreground tabular-nums">
                  {age}
                </span>
              ) : null}
            </h3>
            {hasIntro ? (
              <p className="wrap-anywhere text-xs leading-5 text-popover-foreground">
                {releaseNote.intro}
              </p>
            ) : (
              <ul className="space-y-1.5 ps-4 text-xs leading-5 text-popover-foreground/90">
                {keyReleaseNoteItems(releaseNote.items).map(({ item, key }) => (
                  <li className="list-disc wrap-anywhere" key={key}>
                    {item}
                  </li>
                ))}
              </ul>
            )}
            {releaseUrl && !hasIntro && omittedItemCount > 0 ? (
              <div className="mt-1">
                <ReleaseLink releaseUrl={releaseUrl} shell={shell}>
                  {gt`${plural({ count: omittedItemCount }, { one: part`${{ count: omittedItemCount }} more change on GitHub`, other: part`${{ count: omittedItemCount }} more changes on GitHub` })}`}
                </ReleaseLink>
              </div>
            ) : null}
          </section>
        );
      })}
      {state.omittedReleaseCount > 0 ? (
        <div className="mt-3">
          <ReleaseLink releaseUrl={getDesktopUpdateReleaseHistoryUrl()} shell={shell}>
            {gt`${plural(
              { count: state.omittedReleaseCount },
              {
                one: part`${{ count: state.omittedReleaseCount }} older release on GitHub`,
                other: part`${{ count: state.omittedReleaseCount }} older releases on GitHub`,
              },
            )}`}
          </ReleaseLink>
        </div>
      ) : null}
    </>
  );
}
