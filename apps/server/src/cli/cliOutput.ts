import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as CliOutput from "effect/cli/CliOutput";
import * as TerminalCapabilities from "effect/cli/TerminalCapabilities";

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

const layerPresenter = CliOutput.layerPresenter({
  present: Effect.fnUntraced(function* (event) {
    if (event._tag !== "InvalidInvocation") return yield* CliOutput.defaultPresenter.present(event);
    // Keep stdout empty, so `id=$(supaterm thread start ...)` never captures help text.
    const formatter = yield* CliOutput.Formatter;
    // Root help leaves the server's flags to `start`.
    const isRootFlag =
      event.commandPath.length === 1 &&
      event.errors.every((error) => error._tag !== "UnexpectedArgument");
    const helpPath = isRootFlag ? "supaterm start" : event.commandPath.join(" ");
    yield* Console.error(formatter.formatErrors(event.errors));
    yield* Console.error(
      `\nUsage: ${event.helpDoc.usage}\nRun \`${helpPath} --help\` for details.`,
    );
  }),
});

export const layer = Layer.merge(layerFormatter, layerPresenter);
