import { EnvironmentId, ProviderInstanceId } from "@supaterm/contracts";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  type ParsedLocation,
} from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";
import {
  redirectSettingsEntry,
  retainSettingsScope,
  validateSettingsRouteSearch,
} from "./settingsScopeNavigation";

import { Route as ProvidersRoute } from "../../routes/_chat.settings.providers";

const checkoutSearch = {
  project: "repository:supaterm",
  machine: "remote-server",
  checkout: "remote-server:/home/user/supaterm",
};

function createSettingsRouter(initialEntry = "/settings/general") {
  const root = createRootRoute();
  const settings = createRoute({
    getParentRoute: () => root,
    path: "settings",
    validateSearch: validateSettingsRouteSearch,
    search: { middlewares: [retainSettingsScope] },
    beforeLoad: ({ location }) => {
      if (location.pathname === "/settings") {
        throw redirect({ to: "/settings/general", replace: true });
      }
    },
  });
  const general = createRoute({ getParentRoute: () => settings, path: "general" });
  const projects = createRoute({ getParentRoute: () => settings, path: "projects" });
  const integrations = createRoute({ getParentRoute: () => settings, path: "integrations" });
  const sourceControl = createRoute({ getParentRoute: () => settings, path: "source-control" });
  const providers = createRoute({
    getParentRoute: () => settings,
    path: "providers",
    validateSearch: ProvidersRoute.options.validateSearch,
  });
  const legacyProject = createRoute({
    getParentRoute: () => root,
    path: "projects/$projectKey",
    beforeLoad: ({ params }) => {
      throw redirect({
        to: "/settings/projects",
        search: { project: params.projectKey, machine: undefined },
        replace: true,
      });
    },
  });
  return createRouter({
    routeTree: root.addChildren([
      settings.addChildren([general, projects, integrations, sourceControl, providers]),
      legacyProject,
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
}

describe("settings scope navigation", () => {
  it.each([
    ["/settings", "/settings/general"],
    ["/settings/", "/settings/general"],
    ["/settings/integrations/", "/settings/browser"],
  ])("redirects %s to %s", (pathname, to) => {
    const location = { pathname, hash: "" } as ParsedLocation;
    expect(() => redirectSettingsEntry({ location })).toThrow(
      expect.objectContaining({ options: expect.objectContaining({ to }) }),
    );
  });

  it.each([
    ["/settings/general", "sidebar", "/settings/appearance"],
    ["/settings/general", "navigation-entries", "/settings/appearance"],
    ["/settings/connections", "authorized-clients", "/settings/access"],
    ["/settings/connections", "network-access", "/settings/access"],
  ])("keeps the target and scope when moving %s#%s", (pathname, hash, to) => {
    const location = { pathname, hash } as ParsedLocation;
    expect(() => redirectSettingsEntry({ location })).toThrow(
      expect.objectContaining({
        options: expect.objectContaining({ to, search: true, hash: true }),
      }),
    );
  });

  it("sends a root settings link to the page that holds its anchor", async () => {
    const root = createRootRoute();
    const settings = createRoute({
      getParentRoute: () => root,
      path: "settings",
      beforeLoad: redirectSettingsEntry,
    });
    const router = createRouter({
      routeTree: root.addChildren([
        settings.addChildren(
          ["general", "access"].map((path) =>
            createRoute({ getParentRoute: () => settings, path }),
          ),
        ),
      ]),
      history: createMemoryHistory({ initialEntries: ["/settings/access"] }),
    });
    await router.navigate({ href: "/settings#authorized-clients" });
    expect(router.state.redirect?.options.href).toBe("/settings/general#authorized-clients");
    await router.navigate({ href: "/settings/general#authorized-clients" });
    expect(router.state.redirect?.options.href).toBe("/settings/access#authorized-clients");
  });

  it("opens the settings index only for a root link without an anchor", () => {
    const enterRoot = (hash: string) => () =>
      redirectSettingsEntry({ location: { pathname: "/settings", hash } as ParsedLocation });
    expect(enterRoot("")).toThrow(
      expect.objectContaining({
        options: expect.objectContaining({ state: { settingsIndex: true } }),
      }),
    );
    expect(enterRoot("authorized-clients")).toThrow(
      expect.objectContaining({
        options: expect.objectContaining({ state: {} }),
      }),
    );
  });

  it("clears a checkout when selecting all environments and all projects", async () => {
    const router = createSettingsRouter();
    await router.navigate({ to: "/settings/general", search: checkoutSearch, hash: "old-setting" });
    await router.navigate({
      to: "/settings/general",
      search: { project: undefined, machine: undefined, checkout: undefined },
      hash: "",
    });
    expect(router.state.location.search).toEqual({});
    expect(router.state.location.hash).toBe("");
  });

  it("preserves the checkout through category and settings-search navigation", async () => {
    const router = createSettingsRouter();
    await router.navigate({ to: "/settings/general", search: checkoutSearch, hash: "new-threads" });
    await router.navigate({ to: "/settings/integrations", hash: "", replace: true });
    expect(router.state.location.search).toEqual(checkoutSearch);
    expect(router.state.location.hash).toBe("");
    await router.navigate({ to: "/settings/source-control", hash: "source-control-writing-style" });
    expect(router.state.location.search).toEqual(checkoutSearch);
    expect(router.state.location.hash).toBe("source-control-writing-style");
    await router.navigate({ to: "/settings/projects", hash: "project-defaults" });
    expect(router.state.location.search).toEqual(checkoutSearch);
  });

  it("honors an explicit provider environment and drops its instance on category navigation", async () => {
    const router = createSettingsRouter();
    await router.navigate({ to: "/settings/general", search: checkoutSearch });
    await router.navigate({
      to: "/settings/providers",
      search: {
        environmentId: EnvironmentId.make("provider-server"),
        instanceId: ProviderInstanceId.make("codex-work"),
      },
    });
    expect(router.state.location.search).toEqual({
      machine: "provider-server",
      environmentId: "provider-server",
      instanceId: "codex-work",
    });
    await router.navigate({ to: "/settings/general", hash: "" });
    expect(router.state.location.search).toEqual({ machine: "provider-server" });
  });
});
