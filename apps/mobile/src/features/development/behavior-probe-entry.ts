// Only mobile:behavior's Metro sets the flag, and only development builds load the probe; release
// bundles inline both, so Metro folds this away before collecting dependencies.
if (__DEV__ && process.env.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE === "1") {
  require("./behavior-probe");
}
