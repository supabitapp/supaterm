if (process.env.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE === "1") {
  const global = globalThis as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: object };
  if (!__DEV__)
    global.__REACT_DEVTOOLS_GLOBAL_HOOK__ ??= {
      isDisabled: false,
      supportsFiber: true,
      renderers: new Map(),
      inject: () => 1,
      onScheduleFiberRoot: () => {},
      onCommitFiberRoot: () => {},
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: () => {},
      checkDCE: () => {},
    };
  require("./behavior-probe");
}
