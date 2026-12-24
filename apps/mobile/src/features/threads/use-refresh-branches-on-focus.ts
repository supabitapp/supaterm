import { RegistryContext } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useCallback, useContext } from "react";

import { vcsEnvironment } from "../../state/vcs";

export function useRefreshBranchesOnFocus(
  environmentId: EnvironmentId | undefined,
  cwd: string | null | undefined,
) {
  const registry = useContext(RegistryContext);
  useFocusEffect(
    useCallback(() => {
      if (environmentId === undefined || !cwd) return;
      void runAtomCommand(
        registry,
        vcsEnvironment.refreshLocalStatusForPicker,
        { environmentId, input: { cwd } },
        { reportFailure: false },
      );
    }, [cwd, environmentId, registry]),
  );
}
