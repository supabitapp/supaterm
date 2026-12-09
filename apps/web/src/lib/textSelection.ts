export function hasTextSelection(ownerDocument: Document = document): boolean {
  let element = ownerDocument.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;

  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    return (
      element.selectionStart !== null &&
      element.selectionEnd !== null &&
      element.selectionStart !== element.selectionEnd
    );
  }

  const selection = ownerDocument.getSelection();
  return selection !== null && !selection.isCollapsed;
}
