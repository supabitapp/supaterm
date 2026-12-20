import { SECRET_REQUEST_PRIVACY_NOTE } from "@supaterm/client-runtime/secret-request";
import { useMessages } from "gt-react";
import { LockIcon } from "@supaterm/icons";
import { ContextChip, ContextChipLabel } from "../ContextChip";

export function SavedSecretChip({ name, copyMarkdown }: { name: string; copyMarkdown?: string }) {
  const messages = useMessages();
  return (
    <ContextChip
      data-markdown-copy={copyMarkdown}
      className={copyMarkdown ? "select-all" : undefined}
      title={messages(SECRET_REQUEST_PRIVACY_NOTE)}
    >
      <LockIcon aria-hidden className="text-success" />
      <ContextChipLabel>{name}</ContextChipLabel>
    </ContextChip>
  );
}
