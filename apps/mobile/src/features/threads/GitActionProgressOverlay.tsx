import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { Button } from "../../components/ui/Button";
import { Toast } from "../../components/ui/Toast";
import { useBarInset } from "../../components/ui/useBarInset";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { useReduceMotion } from "../../lib/useReducedMotionPreference";
import type { GitActionProgress } from "../../state/use-vcs-action-state";
import { useGT } from "gt-react-native";

export function GitActionProgressOverlay(props: {
  readonly progress: GitActionProgress;
  readonly onDismiss: () => void;
  readonly onOpenPullRequest?: (url: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const { progress, onDismiss } = props;
  const openPullRequest = props.onOpenPullRequest;
  const reduceMotion = useReduceMotion();
  const top = useBarInset() + 8;
  const handlePress = () => {
    if (progress.prUrl) {
      void (openPullRequest
        ? openPullRequest(progress.prUrl)
        : tryOpenExternalUrl(progress.prUrl, "pull-request"));
      return;
    }
  };

  if (progress.phase === "idle") {
    return null;
  }

  return (
    <Animated.View
      entering={FadeIn.duration(MOBILE_MOTION.enter).reduceMotion(reduceMotion)}
      exiting={FadeOut.duration(MOBILE_MOTION.exit).reduceMotion(reduceMotion)}
      className="absolute inset-x-3 z-[100]"
      style={{ top }}
      pointerEvents="box-none"
      onAccessibilityEscape={onDismiss}
    >
      <Toast
        singleLine
        message={progress.label ?? gt`Source control`}
        description={progress.description ?? undefined}
        tone={
          progress.phase === "error"
            ? "danger"
            : progress.phase === "success"
              ? "success"
              : "default"
        }
        busy={progress.phase === "running"}
        action={
          progress.prUrl ? (
            <Button
              label={gt({ context: "verb, opens the pull request" })`View`}
              onPress={handlePress}
            />
          ) : undefined
        }
      />
    </Animated.View>
  );
}
