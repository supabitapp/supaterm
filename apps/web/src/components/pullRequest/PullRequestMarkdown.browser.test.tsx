import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import type { AssetResource } from "@supaterm/contracts/assets";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { render } from "../../../test/render";
import { PullRequestMarkdown, PullRequestMarkdownContext } from "./PullRequestMarkdown";

const requested = vi.hoisted(() => [] as Array<AssetResource | null>);
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: (_environmentId, resource) => {
    requested.push(resource);
    return { _tag: "Loading" };
  },
}));

function setup() {
  requested.length = 0;
}

async function renderBody(
  host: string,
  options: {
    lineBreaks?: boolean;
    repository?: string;
    text?: string;
    artifactUrl?: string;
    url?: string;
  } = {},
) {
  const { repository = null, text = "first line\nsecond line", url, ...props } = options;
  const context = {
    remarkPlugins: [],
    rehypePlugins: [],
    lineBreaks: sourceControlClients.get(host).hardLineBreaks ?? false,
    threadRef: null,
    repository,
    page: url === undefined ? null : { provider: host, url },
  };
  return render(
    <PullRequestMarkdownContext value={context}>
      <PullRequestMarkdown
        text={text}
        cwd="/repo"
        environmentId={EnvironmentId.make("local")}
        {...props}
      />
    </PullRequestMarkdownContext>,
  );
}

it("opens relative artifact links on the report's host", async () => {
  await using screen = await renderBody("github", {
    artifactUrl: "https://github.com/acme/web/pull/7/artifacts/3",
    text: "[Next](./4) and [External](https://example.com/report)",
  });
  await expect
    .element(screen.getByRole("link", { name: "Next" }))
    .toHaveAttribute("href", "https://github.com/acme/web/pull/7/artifacts/4");
  await expect
    .element(screen.getByRole("link", { name: "External" }))
    .toHaveAttribute("href", "https://example.com/report");
});

it.each(["github"])("%s breaks a single newline", async (host) => {
  await using screen = await renderBody(host);
  await expect.element(screen.getByText(/first line/)).toBeInTheDocument();
  expect(screen.container.querySelectorAll("p br")).toHaveLength(1);
});

it.each(["gitlab"])("%s joins a single newline", async (host) => {
  await using screen = await renderBody(host);
  await expect.element(screen.getByText(/first line/)).toBeInTheDocument();
  expect(screen.container.querySelectorAll("p br")).toHaveLength(0);
});

it("keeps issue and PR paths out of the viewer's workspace", async () => {
  setup();
  const environmentId = EnvironmentId.make("local");
  await using screen = await render(
    <PullRequestMarkdown
      text={[
        "Check `~/.agents/skills` and `~/.cursor/skills`, then /tmp/example.ts.",
        "[local](src/main.ts) and [online](https://example.com/docs)",
        "![screenshot](./shot.png)",
      ].join("\n\n")}
      cwd="/repo"
      environmentId={environmentId}
      threadRef={{ environmentId, threadId: ThreadId.make("review") }}
    />,
  );
  await expect.element(screen.getByRole("link", { name: "online" })).toBeInTheDocument();
  expect(screen.container.textContent).toContain(
    "Check ~/.agents/skills and ~/.cursor/skills, then /tmp/example.ts.",
  );
  expect(screen.container.querySelectorAll("a")).toHaveLength(1);
  expect(requested.some((resource) => resource?._tag === "media-file")).toBe(false);
});

it("loads the body's host media in the pull request's repository, not the checkout's", async () => {
  setup();
  const image = "https://github.com/user-attachments/assets/7195f963-51a9-4331-be74-3e06be760422";
  const video = "https://github.com/user-attachments/assets/2f8c1a90-1b2c-4d5e-8f90-abcdef123456";
  await using _screen = await renderBody("github", {
    repository: "enterprise/private",
    text: `![shot](${image})\n\n${video}`,
  });
  await vi.waitFor(() =>
    expect(requested).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cwd: "/repo",
          url: expect.stringContaining("7195f963"),
          repository: "enterprise/private",
        }),
        expect.objectContaining({
          cwd: "/repo",
          url: expect.stringContaining("2f8c1a90"),
          repository: "enterprise/private",
        }),
      ]),
    ),
  );
});

it("loads a GitLab upload linked on its own line through the server", async () => {
  setup();
  await using _screen = await renderBody("gitlab", {
    repository: "acme/app",
    url: "https://gitlab.com/acme/app/-/merge_requests/7",
    text: "[demo](/uploads/0123456789abcdef0123456789abcdef/demo.mp4)",
  });
  await vi.waitFor(() =>
    expect(requested).toEqual([
      expect.objectContaining({
        url: "https://gitlab.com/acme/app/uploads/0123456789abcdef0123456789abcdef/demo.mp4",
        repository: "acme/app",
      }),
    ]),
  );
});

it("decodes a media link label's character references as the host does", async () => {
  await using screen = await renderBody("github", {
    text: "[Fix &amp; demo](https://example.com/shot.png)",
  });
  await expect.element(screen.getByRole("img", { name: "Fix & demo" })).toBeInTheDocument();
});

it("keeps a body's backslash-escaped brackets as text, as its forge does, and renders dollar math", async () => {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, mathRenderingEnabled: true });
  onTestFinished(() => __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS));
  await using screen = await renderBody("github", {
    text: "- [T-1](https://x.dev/T-1) - \\[Endpoint MFE\\] text, \\(foo bar\\)\n\n$x^2$",
  });
  await expect
    .element(screen.getByText("[Endpoint MFE] text, (foo bar)", { exact: false }))
    .toBeInTheDocument();
  expect(screen.container.querySelectorAll("[data-markdown-math]")).toHaveLength(1);
});
