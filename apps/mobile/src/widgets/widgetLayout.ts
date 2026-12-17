import { createWidget, type WidgetEnvironment } from "expo-widgets";

export function registerWidget<
  Props extends object,
  Configuration extends object | undefined,
  Layout,
>(
  name: string,
  layout: (props: Props, environment: WidgetEnvironment<Configuration>) => Layout,
  render: (
    props: Props,
    environment: WidgetEnvironment<Configuration>,
    layout: Layout,
  ) => React.JSX.Element,
) {
  // Expo compiles both widget functions into isolated source strings. Only bundled code goes here.
  const component =
    typeof render === "string" && typeof layout === "string"
      ? `function(p,e){return (${render})(p,e,(${layout})(p,e))}`
      : (props: Props, environment: WidgetEnvironment<Configuration>) =>
          render(props, environment, layout(props, environment));
  return createWidget<Props, Configuration>(
    name,
    component as (props: Props, environment: WidgetEnvironment<Configuration>) => React.JSX.Element,
  );
}
