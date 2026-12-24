export interface SecretTextInputHandle {
  readonly focus: () => void;
}

export interface SecretTextInputProps {
  readonly accessibilityLabel: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  /** Receives the field's current text, so a submit never uses a stale render of it. */
  readonly onSubmitEditing: (value: string) => void;
  readonly showPasteButton?: boolean;
  readonly editable: boolean;
  /** Hides masked text on iOS, which offers to save a masked field that leaves with text in it. */
  readonly saving?: boolean;
  /** False shows the text with no eye toggle. Defaults to true. */
  readonly secret?: boolean;
  /** Drops the box, for a field inside a list row. */
  readonly plain?: boolean;
  /** iOS only: the Android field can't be focused from here. */
  readonly onMount?: (handle: SecretTextInputHandle | null) => void;
}
