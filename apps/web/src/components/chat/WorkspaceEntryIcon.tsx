import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { formatAttachmentSize } from "@supaterm/client-runtime/state/attachments";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { useMessages } from "gt-react";

import { useFileMetadata } from "../../hooks/useFileMetadata";
import { TooltipPath } from "../ui/tooltip";
import { ProjectPathIcon } from "./MentionedProjectIcon";
import { PierreEntryIcon } from "./PierreEntryIcon";

interface WorkspaceEntryIconProps {
  path: string;
  environmentId?: EnvironmentId | null | undefined;
  cwd?: string | undefined;
  theme: "light" | "dark";
}

export function WorkspaceEntryIcon(props: WorkspaceEntryIconProps) {
  return (
    <ProjectPathIcon
      path={props.path}
      environmentId={props.environmentId}
      cwd={props.cwd}
      fallback={<FileMetadataIcon {...props} />}
    />
  );
}

function FileMetadataIcon(props: WorkspaceEntryIconProps) {
  const metadata = useFileMetadata(props.environmentId, props.path, props.cwd);
  return (
    <PierreEntryIcon
      pathValue={props.path}
      kind={metadata?.kind === "directory" ? "directory" : "file"}
      mimeType={metadata?.mimeType}
      theme={props.theme}
    />
  );
}

export function WorkspaceEntryTooltip(props: {
  path: string;
  label?: string;
  environmentId?: EnvironmentId | null | undefined;
  cwd?: string | undefined;
}) {
  const metadata = useFileMetadata(props.environmentId, props.path, props.cwd);
  const locale = useFormattingLocale();
  const messages = useMessages();
  return (
    <>
      <TooltipPath>{props.label ?? props.path}</TooltipPath>
      {metadata?.byteLength === undefined
        ? null
        : ` · ${formatAttachmentSize(metadata.byteLength, messages, locale)}`}
    </>
  );
}
