import { PrimaryConnectionTarget } from "@supaterm/client-runtime/connection";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Option from "effect/Option";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import "~/index.css";
import { chooseAudioDestination } from "../../speech/voiceConsent";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { VoiceSettingsPanel } from "./VoiceSettingsPanel";
import { SettingsScopeProvider } from "./SettingsScopeContext";

vi.mock(import("../../state/session"), { spy: true });
vi.mock("../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/environments")>()),
  useEnvironments: () => ({
    environments: [
      {
        environmentId: "voice-host",
        label: "Laptop",
        connection: { phase: "available" },
        serverConfig: {
          secretProviderSettings: true,
          secretReferences: true,
          settings: {
            secretProviders: {
              work: { kind: "one_password", label: "Work vault", config: { account: "work" } },
            },
          },
          environment: {
            platform: { os: "linux", arch: "x64" },
            capabilities: {
              voiceTranscription: true,
              cloudVoiceTranscription: true,
              openRouterSignIn: true,
            },
          },
        },
      },
    ],
  }),
}));

const id = EnvironmentId.make("voice-host");

const panel = () => (
  <SettingsScopeProvider search={{}} onChange={() => {}}>
    <VoiceSettingsPanel />
  </SettingsScopeProvider>
);

async function withVoicePanel(
  route: (url: URL, request: RequestInfo | URL, init?: RequestInit) => Promise<Response> | null,
  body: (screen: Awaited<ReturnType<typeof render>>) => Promise<void>,
  httpBaseUrl = window.location.origin,
) {
  const target = new PrimaryConnectionTarget({
    environmentId: id,
    label: "Laptop",
    httpBaseUrl,
    wsBaseUrl: "ws://localhost",
  });
  const prepared = Option.some({
    ...target,
    target,
    socketUrl: target.wsBaseUrl,
    httpAuthorization: null,
  });
  using cleanup = new DisposableStack();
  cleanup.defer(() => chooseAudioDestination(null));
  const fetch = globalThis.fetch;
  using _network = vi.spyOn(globalThis, "fetch").mockImplementation((request, init) => {
    const url = new URL(request instanceof Request ? request.url : request, window.location.href);
    return route(url, request, init) ?? fetch(request, init);
  });
  await vi.mocked(useEnvironmentScope).withImplementation(
    () => true,
    async () => {
      await vi.mocked(usePreparedConnection).withImplementation(
        () => prepared,
        async () => {
          await using screen = await render(panel());
          await body(screen);
        },
      );
    },
  );
}

it("cancelling a provider's setup keeps the current destination and writes nothing", async () => {
  chooseAudioDestination({ kind: "environment", environmentId: id });
  const writes: unknown[] = [];
  await withVoicePanel(
    (url, request, init) => {
      if (url.pathname === "/api/voice/cloud/keys")
        return Promise.resolve(Response.json({ openai: false, xai: true }));
      if (url.pathname !== "/api/voice/cloud/openai/key") return null;
      return new Request(request, init).json().then((body) => {
        writes.push(body);
        return new Response(null, { status: 204 });
      });
    },
    async (screen) => {
      const destination = screen.getByRole("combobox", { name: "Transcribe with" });
      await expect.element(destination).toHaveTextContent("Laptop");
      await destination.click();
      await page.getByRole("option", { name: "OpenAI via Laptop" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect.element(dialog).not.toBeInTheDocument();
      await expect.element(destination).toHaveTextContent("Laptop");
      expect(writes).toEqual([]);
    },
  );
});

it("enables the chosen provider only after a successful setup", async () => {
  chooseAudioDestination({ kind: "environment", environmentId: id });
  const writes: unknown[] = [];
  let rejectNextWrite = true;
  await withVoicePanel(
    (url, request, init) => {
      if (url.pathname === "/api/voice/cloud/keys")
        return Promise.resolve(Response.json({ openai: writes.length > 0, xai: true }));
      if (url.pathname !== "/api/voice/cloud/openai/key") return null;
      if (rejectNextWrite) {
        rejectNextWrite = false;
        return Promise.resolve(new Response(null, { status: 403 }));
      }
      return new Request(request, init).json().then((body) => {
        writes.push(body);
        return new Response(null, { status: 204 });
      });
    },
    async (screen) => {
      const destination = screen.getByRole("combobox", { name: "Transcribe with" });
      await destination.click();
      await page.getByRole("option", { name: "OpenAI via Laptop" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("combobox", { name: "OpenAI API key source" }).click();
      await page.getByRole("option", { name: "Work vault" }).click();
      await dialog.getByLabelText("OpenAI API key reference").fill("op://Work/Voice/key");
      await userEvent.keyboard("{Enter}");
      await expect.element(dialog.getByRole("alert")).toBeVisible();
      expect(writes).toEqual([]);
      await expect.element(dialog.getByRole("button", { name: "Save and enable" })).toBeEnabled();
      await dialog.getByLabelText("OpenAI API key reference").click();
      await userEvent.keyboard("{Enter}");
      await expect.element(dialog).not.toBeInTheDocument();
      await expect.element(destination).toHaveTextContent("OpenAI via Laptop");
      expect(writes).toEqual([{ key: { provider: "work", reference: "op://Work/Voice/key" } }]);
    },
  );
});

it.each(["Grok Voice Transcribe", "ElevenLabs"])(
  "uses the saved %s key and turns dictation off",
  async (provider) => {
    chooseAudioDestination({ kind: "environment", environmentId: id });
    await withVoicePanel(
      (url) =>
        url.pathname === "/api/voice/cloud/keys"
          ? Promise.resolve(Response.json({ openai: false, xai: true, elevenlabs: true }))
          : null,
      async (screen) => {
        const destination = screen.getByRole("combobox", { name: "Transcribe with" });
        await destination.click();
        await page.getByRole("option", { name: `${provider} via Laptop` }).click();
        await page
          .getByRole("dialog")
          .getByRole("button", { name: `Use ${provider}` })
          .click();
        await expect.element(destination).toHaveTextContent(`${provider} via Laptop`);
        const silence = screen.getByRole("switch", { name: "Skip silence" });
        if (provider === "ElevenLabs") await expect.element(silence).not.toBeInTheDocument();
        else await expect.element(silence).toBeVisible();
        await destination.click();
        await page.getByRole("option", { name: "Off", exact: true }).click();
        await expect.element(destination).toHaveTextContent("Off");
      },
    );
  },
);

it.each(["paste", "callback", "superseded", "blocked popup"])(
  "handles OpenRouter sign-in with %s",
  async (flow) => {
    chooseAudioDestination({ kind: "environment", environmentId: id });
    const codes: unknown[] = [];
    using _tab = vi
      .spyOn(window, "open")
      .mockReturnValue(
        flow === "blocked popup"
          ? null
          : ({ document: document.implementation.createHTMLDocument() } as Window),
      );
    await withVoicePanel(
      (url, request, init) => {
        if (url.pathname === "/api/voice/cloud/openrouter/models")
          return Promise.resolve(
            Response.json({ models: [{ id: "openai/whisper-large-v3-turbo", name: "Whisper" }] }),
          );
        if (url.pathname === "/api/voice/cloud/keys")
          return Promise.resolve(Response.json({ openai: false, xai: false, openrouter: false }));
        if (url.pathname === "/api/voice/cloud/openrouter/sign-in")
          return Promise.resolve(
            Response.json({ authorizationUrl: "https://openrouter.ai/auth", state: "test-state" }),
          );
        if (url.pathname === "/api/voice/cloud/openrouter/sign-in/status") {
          if (flow === "superseded") chooseAudioDestination(null);
          return Promise.resolve(Response.json({ status: "signed-in" }));
        }
        if (url.pathname !== "/api/voice/cloud/openrouter/sign-in/code")
          return Promise.resolve(new Response(null, { status: 404 }));
        return new Request(request, init).json().then((body) => {
          codes.push(body);
          return new Response(null, { status: 204 });
        });
      },
      async (screen) => {
        const destination = screen.getByRole("combobox", { name: "Transcribe with" });
        await destination.click();
        await page.getByRole("option", { name: "OpenRouter via Laptop" }).click();
        const dialog = page.getByRole("dialog");
        await expect.element(dialog.getByText(/Signing in replaces any saved key/)).toBeVisible();
        await dialog.getByRole("button", { name: "Sign in with OpenRouter" }).click();
        if (flow === "blocked popup") {
          const link = dialog.getByRole("link", { name: "Continue to OpenRouter" });
          await expect.element(link).toHaveAttribute("href", "https://openrouter.ai/auth");
          await dialog.getByRole("button", { name: "Cancel" }).click();
          await expect.element(destination).toHaveTextContent("Laptop");
          return;
        }
        if (flow === "paste") {
          const code = dialog.getByLabelText("Code from OpenRouter");
          await code.fill("test-code");
          await vi.mocked(usePreparedConnection).withImplementation(
            () => Option.none(),
            async () => {
              await screen.rerender(panel());
              await expect.element(code).not.toBeInTheDocument();
            },
          );
          await screen.rerender(panel());
          await expect.element(code).toHaveValue("test-code");
          await dialog.getByRole("button", { name: "Finish" }).click();
        }
        await expect.element(dialog).not.toBeInTheDocument();
        expect(codes).toEqual(flow === "paste" ? [{ state: "test-state", code: "test-code" }] : []);
        await expect
          .element(destination)
          .toHaveTextContent(flow === "superseded" ? "Off" : "OpenRouter via Laptop");
      },
      flow === "paste" ? "http://192.0.2.1" : "https://environment.example.test",
    );
  },
);
