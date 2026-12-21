import { ClipboardPasteButton } from "expo-clipboard";
import { useState } from "react";
import { View } from "react-native";
import { withUniwind } from "uniwind";

import { AppTextInput } from "./AppText";
import { SecretRevealButton } from "./SecretRevealButton";
import type { SecretTextInputProps } from "./SecretTextInput.types";

const PasteButton = withUniwind(ClipboardPasteButton, {
  backgroundColor: { fromClassName: "backgroundColorClassName", styleProperty: "backgroundColor" },
  foregroundColor: { fromClassName: "foregroundColorClassName", styleProperty: "accentColor" },
});

/** Masked field for a value that must stay out of password managers and suggestions. */
export function SecretTextInput(props: SecretTextInputProps) {
  const [revealed, setRevealed] = useState(false);
  const canPaste = props.showPasteButton && props.editable && !revealed && !props.value;
  return (
    <View className="justify-center">
      <AppTextInput
        className={canPaste ? "pr-28" : "pr-12"}
        accessibilityLabel={props.accessibilityLabel}
        placeholder={props.placeholder}
        value={props.value}
        onChangeText={props.onChangeText}
        editable={props.editable}
        secureTextEntry={!revealed}
        autoCorrect={false}
        autoCapitalize="none"
        autoComplete="off"
        // iOS offers to save any other secure field next to a text field as a login.
        textContentType="oneTimeCode"
        importantForAutofill="no"
        spellCheck={false}
        returnKeyType="done"
        onSubmitEditing={(event) => props.onSubmitEditing(event.nativeEvent.text)}
      />
      <View className="absolute right-1.5 flex-row items-center gap-2">
        {canPaste ? (
          <PasteButton
            acceptedContentTypes={["plain-text"]}
            displayMode="iconOnly"
            backgroundColorClassName="bg-input"
            foregroundColorClassName="accent-icon-muted"
            style={{ width: 44, height: 44 }}
            onPress={(data) => {
              if (data.type === "text") props.onChangeText(data.text);
            }}
          />
        ) : null}
        <SecretRevealButton revealed={revealed} onPress={() => setRevealed(!revealed)} />
      </View>
    </View>
  );
}
