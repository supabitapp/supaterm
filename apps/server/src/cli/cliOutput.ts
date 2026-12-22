import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CliOutput, TerminalCapabilities } from "effect/cli";

const layerFormatter = Layer.effect(
  CliOutput.Formatter,
  Effect.map(TerminalCapabilities.TerminalCapabilities, ({ canColor }) => {
    const formatter = CliOutput.defaultFormatter({ colors: canColor, globalFlags: "summary" });
    return {
      ...formatter,
      // Root takes the server's flags too. `Flag.withHidden` would also drop them from typo hints.
      formatHelpDoc: (doc) =>
        formatter.formatHelpDoc(
          doc.commandPath?.length === 1
            ? {
                ...doc,
                flags: [],
                globalFlags: (doc.globalFlags ?? []).map((flag) =>
                  flag.type.includes("|") ? { ...flag, type: "choice" } : flag,
                ),
              }
            : doc,
        ),
    } satisfies CliOutput.Formatter;
  }),
);

export const layer = layerFormatter;
