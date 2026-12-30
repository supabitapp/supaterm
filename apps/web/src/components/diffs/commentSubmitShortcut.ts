interface CommentShortcutEvent {
  readonly key: string;
  readonly repeat: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

export function isCommentSubmitShortcut(event: CommentShortcutEvent): boolean {
  return (
    event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey
  );
}

export function isCommentCancelShortcut(event: CommentShortcutEvent): boolean {
  return (
    event.key === "Escape" &&
    !event.repeat &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
