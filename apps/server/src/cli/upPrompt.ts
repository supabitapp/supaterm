import * as Effect from "effect/Effect";
import * as Terminal from "effect/Terminal";
import * as Prompt from "effect/cli/Prompt";

const choices = {
  relay: ["Encrypted Relay", "Connect across networks without opening a port."],
  lan: ["Local network", "Plain HTTP on LAN and tailnet. Use only on trusted networks."],
} as const;

export type Route = keyof typeof choices;
type Routes = Record<Route, boolean>;

export const chooseRoutes = Effect.fn("cli.up.choose_routes")(function* (
  available: ReadonlyArray<Route>,
  routes: Routes,
) {
  const theme = yield* Prompt.Theme;
  const terminal = yield* Terminal.Terminal;
  const initial = { index: 0, routes };
  const lines = ({ index, routes }: typeof initial) => [
    "? How should other devices connect?",
    ...available.flatMap((key, i) => [
      `${i === index ? theme.pointer : " "} ${routes[key] ? theme.checkboxOn : theme.checkboxOff} ${choices[key][0]}`,
      `    ${choices[key][1]}`,
    ]),
    "↑↓ Move   Space Toggle   Enter Continue   Ctrl+C Cancel",
  ];
  return yield* Prompt.Custom<typeof initial, Routes>(initial, {
    render: (state, action) => {
      if (action._tag === "Submit") {
        const selected = available.flatMap((key) => (action.value[key] ? [choices[key][0]] : []));
        return Effect.succeed(`${theme.tick} Selected: ${selected.join(", ") || "None"}\n`);
      }
      const frame = lines(state);
      const active = 1 + state.index * 2;
      if (theme.colors) frame[active] = `${theme.primaryColor}${frame[active]}\x1b[0m`;
      return Effect.succeed("\x1b[?25l" + frame.join("\n"));
    },
    clear: (state) =>
      Effect.map(terminal.columns, (columns) => {
        const rows = lines(state).reduce(
          (n, line) => n + Math.ceil(line.length / (columns || 80)),
          0,
        );
        return "\r\x1b[2K" + "\x1b[1A\x1b[2K".repeat(rows - 1);
      }),
    process: ({ key }, state) =>
      Effect.sync(() => {
        if (key.name === "return" || key.name === "enter")
          return { _tag: "Submit", value: state.routes } as const;
        const route = available[state.index]!;
        if (key.name === "space")
          return {
            _tag: "NextFrame",
            state: { ...state, routes: { ...state.routes, [route]: !state.routes[route] } },
          } as const;
        const move =
          key.name === "up" || key.name === "k"
            ? -1
            : key.name === "down" || key.name === "j" || key.name === "tab"
              ? 1
              : 0;
        const index = (state.index + move + available.length) % available.length;
        return { _tag: "NextFrame", state: { ...state, index } } as const;
      }),
  });
});
