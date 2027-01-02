import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { decodeSpeechUpload } from "@supaterm/shared/speech";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";
import {
  chooseVoiceDestination,
  dictationActiveAtom,
  disconnectedVoiceDestinationAtom,
  localVoiceTranscriberAtom,
  queuedVoiceTranscriptionInputsAtom,
  resolveQueuedVoiceTranscriber,
  voiceGrantAtom,
  voiceRouteAtom,
} from "./voiceDestination";
import { launchFreshAtom } from "../../state/launch-fresh";
import { threadOutboxManager } from "../../state/thread-outbox";
import { readVoiceGrant } from "./voiceGrantStorage";

const mocks = vi.hoisted(() => ({
  read: vi.fn<() => Promise<string | null>>(async () => null),
  write: vi.fn(),
  markerRead: vi.fn<() => string>(),
  markerWrite: vi.fn<(id: string) => void>(),
  probe: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
  voiceM4a: undefined as "decode" | "passthrough" | undefined,
}));
// null takes a host offline; each number is one established connection to it.
const link = await vi.hoisted(async () => {
  const { Atom } = await import("effect/reactivity");
  return Atom.family((_id: string) => Atom.make<number | null>(0));
});
const launch = vi.hoisted(() => ({ settled: Promise.resolve() }));
vi.mock("../../lib/launchSettled", () => ({ whenLaunchSettled: () => launch.settled }));
vi.mock("../../state/thread-outbox", () => ({
  threadOutboxManager: { queuedMessagesByThreadKeyAtom: Atom.make({}).pipe(Atom.keepAlive) },
}));
vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({ decodeRecording: async () => new Uint8Array([0, 0]) }),
}));
vi.mock("expo/fetch", () => ({ fetch: mocks.fetch }));
vi.mock("expo-file-system", () => ({
  Paths: { document: "file:///app/" },
  File: class {
    textSync = mocks.markerRead;
    writeSync = mocks.markerWrite;
    bytes = async () => new Uint8Array([1, 2, 3]);
    write(id: string) {
      return Promise.resolve().then(() => mocks.markerWrite(id));
    }
  },
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: mocks.read,
  setItem: mocks.write,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
}));
vi.mock("../../lib/uuid", () => {
  let nextGrant = 0;
  return { uuidv4: () => `test-grant-${++nextGrant}` };
});
vi.mock("../../state/launch-fresh", () => ({ launchFreshAtom: Atom.make(true) }));
vi.mock("../../lib/protectedData", () => ({ whenProtectedDataAvailable: async () => {} }));
vi.mock("../../lib/appState", () => ({ subscribeAppActive: () => () => {} }));
vi.mock("../../native/voiceTranscription", () => ({ getLocalVoiceTranscriber: async () => null }));
vi.mock("../../connection/runtime", async () => ({
  connectionAtomRuntime: Atom.runtime((await import("effect/http")).FetchHttpClient.layer),
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: Atom.make(AsyncResult.success({})),
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: {
    presentationAtom: Atom.family((id: string) => {
      mocks.probe(id);
      return Atom.make((get) => ({
        entry: { target: { label: id } },
        connection: { phase: id === "offline" || get(link(id)) === null ? "offline" : "connected" },
        serverConfig: {
          environment: {
            capabilities: { voiceTranscription: true, cloudVoiceTranscription: true },
          },
        },
      }));
    }),
  },
}));
vi.mock("../../state/session", async () => {
  const Option = await import("effect/Option");
  return {
    environmentSession: {
      preparedConnectionValueAtom: Atom.family((environmentId: string) =>
        Atom.make((get) => {
          const connection = get(link(environmentId));
          return connection === null
            ? Option.none()
            : Option.some({
                environmentId,
                httpBaseUrl: `https://${environmentId}.test`,
                httpAuthorization: { _tag: "Bearer", token: `fixture-${connection}` },
                descriptor: {
                  capabilities: {
                    get voiceM4a() {
                      return mocks.voiceM4a;
                    },
                  },
                },
              });
        }),
      ),
      sessionStateAtom: Atom.family((_id: string) => Atom.make(true)),
      transportSessionAtom: Atom.family((id: string) =>
        Atom.make(AsyncResult.success(Option.some({ id }))),
      ),
    },
    sessionHasScope: (granted: boolean) => granted,
  };
});

const readyStatus = () =>
  Response.json({
    supported: true,
    state: "ready",
    modelId: "fixture",
    model: "Fixture",
    size: 1,
    supportsStreaming: false,
    supportsTranslation: false,
    acceleration: "cpu",
    modelUnloadTimeout: "never",
    gpuDevices: [],
    benchmarkTier: "cpu",
  });

it.each(["secure store", "marker"])(
  "revokes across restarts when writing the %s fails",
  async (failedStore) => {
    let saved: string | null = null;
    let marker = "";
    mocks.read.mockImplementation(async () => saved);
    mocks.write.mockImplementation((_key: string, value: string) => {
      saved = value;
    });
    mocks.markerRead.mockImplementation(() => marker);
    mocks.markerWrite.mockImplementation((id) => {
      marker = id;
    });
    const host = EnvironmentId.make("my-server");
    try {
      chooseVoiceDestination(host);
      expect(marker).toBe(appAtomRegistry.get(voiceGrantAtom)?.id);
      expect((await readVoiceGrant())?.destination.environmentId).toBe(host);
      mocks.markerRead.mockReturnValueOnce("");
      expect(await readVoiceGrant()).toBeNull();
      const old = { saved, marker };
      const failedWrite = failedStore === "secure store" ? mocks.write : mocks.markerWrite;
      failedWrite.mockImplementationOnce(() => {
        throw new Error("storage unavailable");
      });
      chooseVoiceDestination(null);
      expect(failedStore === "secure store" ? saved : marker).toBe(
        failedStore === "secure store" ? old.saved : old.marker,
      );
      expect(await readVoiceGrant()).toBeNull();
      chooseVoiceDestination(host);
      failedWrite.mockImplementationOnce(() => {
        throw new Error("storage unavailable");
      });
      expect(() => chooseVoiceDestination(EnvironmentId.make("other-host"))).toThrow();
      expect(appAtomRegistry.get(voiceGrantAtom)).toBeNull();
      expect(await readVoiceGrant()).toBeNull();
    } finally {
      mocks.read.mockReset();
      mocks.write.mockReset();
      mocks.markerRead.mockReset();
      mocks.markerWrite.mockReset();
      appAtomRegistry.reset();
    }
  },
);

it("keeps local as the default and never reuses consent for a reselected host", async () => {
  const unmount = appAtomRegistry.mount(voiceRouteAtom);
  try {
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    expect(mocks.probe).not.toHaveBeenCalled();
    chooseVoiceDestination(EnvironmentId.make("offline"));
    // An unreachable host still records, so Send can queue the recording as a voice message.
    const unreachable = await appAtomRegistry
      .get(voiceRouteAtom)!
      .transcriber!.prepare({ signal: new AbortController().signal });
    await expect(
      unreachable.start?.("file:///voice.m4a", { signal: new AbortController().signal }),
    ).resolves.toBeNull();
    await expect(
      unreachable.transcribe("file:///voice.m4a", { signal: new AbortController().signal }),
    ).rejects.toThrow("Reconnect to transcribe this recording.");
    expect(mocks.fetch).not.toHaveBeenCalled();
    // Its keys cannot be read while it is offline, which must not hide the mic.
    chooseVoiceDestination(EnvironmentId.make("offline"), "openai");
    expect(appAtomRegistry.get(disconnectedVoiceDestinationAtom)).toBe("offline");
    const host = EnvironmentId.make("my-server");
    chooseVoiceDestination(host);
    const first = appAtomRegistry.get(voiceRouteAtom)?.transcriber;
    expect(first).toBeTruthy();
    chooseVoiceDestination(null);
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    chooseVoiceDestination(host);
    const current = appAtomRegistry.get(voiceRouteAtom)?.transcriber;
    await expect(first!.prepare({ signal: new AbortController().signal })).rejects.toThrow(
      "Your transcription choice changed.",
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
    mocks.fetch
      .mockResolvedValueOnce(readyStatus())
      .mockResolvedValueOnce(Response.json({ text: "hello" }));
    const options = { signal: new AbortController().signal };
    const recording = await current!.prepare(options);
    await expect(recording.transcribe("file:///voice.m4a", options)).resolves.toBe("hello");
    expect(mocks.fetch.mock.calls.map(([url, init]) => [String(url), init?.redirect])).toEqual([
      ["https://my-server.test/api/voice/status", "error"],
      ["https://my-server.test/api/voice/transcribe", "error"],
    ]);
    chooseVoiceDestination(host, "openai");
    const cloud = appAtomRegistry.get(voiceRouteAtom)!.transcriber!;
    mocks.fetch.mockResolvedValueOnce(Response.json({ openai: false, xai: true }));
    const missingKey = await cloud.prepare(options);
    await expect(missingKey.start?.("file:///voice.m4a", options)).rejects.toMatchObject({
      code: "unavailable",
      message: expect.stringContaining("Add your OpenAI API key"),
    });
    mocks.fetch.mockResolvedValueOnce(Response.json({ openai: true, xai: true }));
    const recorded = await cloud.prepare(options);
    chooseVoiceDestination(host, "xai");
    await expect(recorded.transcribe("file:///voice.m4a", options)).rejects.toThrow(
      "Your transcription choice changed.",
    );
    mocks.fetch
      .mockResolvedValueOnce(Response.json({ openai: true, xai: true }))
      .mockResolvedValueOnce(Response.json({ text: "cloud" }));
    const next = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
    await expect(next.transcribe("file:///voice.m4a", options)).resolves.toBe("cloud");
    mocks.fetch.mockResolvedValueOnce(
      Response.json(
        {
          _tag: "CloudSpeechError",
          provider: "xai",
          reason: "rejected-key",
        },
        { status: 422 },
      ),
    );
    await expect(next.transcribe("file:///voice.m4a", options)).rejects.toMatchObject({
      _tag: "VoiceTranscriptionError",
      code: "transcription-failed",
      message: expect.stringContaining("rejected this API key"),
    });
    expect(mocks.fetch.mock.calls.slice(2).map(([url]) => new URL(String(url)).pathname)).toEqual([
      "/api/voice/cloud/keys",
      "/api/voice/cloud/keys",
      "/api/voice/cloud/keys",
      "/api/voice/cloud/xai/transcribe",
      "/api/voice/cloud/xai/transcribe",
    ]);
    // OpenRouter without a model is no destination; with one, the exact id travels with the audio.
    chooseVoiceDestination(host, "openrouter");
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    chooseVoiceDestination(host, "openrouter", "acme/transcribe-1");
    mocks.fetch
      .mockResolvedValueOnce(Response.json({ openai: true, xai: true, openrouter: true }))
      .mockResolvedValueOnce(Response.json({ text: "routed" }));
    const routed = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
    await expect(routed.transcribe("file:///voice.m4a", options)).resolves.toBe("routed");
    const upload = new URL(String(mocks.fetch.mock.lastCall![0]));
    expect(upload.pathname).toBe("/api/voice/cloud/openrouter/transcribe");
    expect(upload.searchParams.get("model")).toBe("acme/transcribe-1");
    const failWrite = () => {
      throw new Error("Device storage is unavailable");
    };
    mocks.markerWrite.mockImplementationOnce(failWrite);
    mocks.write.mockImplementationOnce(failWrite);
    expect(() => chooseVoiceDestination(null)).toThrow("Device storage is unavailable");
    expect(appAtomRegistry.get(voiceGrantAtom)).toBeNull();
    await expect(current!.prepare(options)).rejects.toThrow("Your transcription choice changed.");
  } finally {
    unmount();
    appAtomRegistry.reset();
  }
});

it("uploads M4A only when the server connected at transcription time can read it", async () => {
  const host = EnvironmentId.make("my-server");
  const options = { signal: new AbortController().signal };
  const uploaded = async (provider: "xai" | undefined, mode: typeof mocks.voiceM4a) => {
    chooseVoiceDestination(host, provider);
    mocks.fetch.mockResolvedValueOnce(
      provider ? Response.json({ openai: false, xai: true }) : readyStatus(),
    );
    mocks.voiceM4a = undefined;
    const recording = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
    await recording.start?.("file:///voice.m4a", options);
    mocks.voiceM4a = mode;
    mocks.fetch.mockResolvedValueOnce(Response.json({ text: "hello" }));
    await recording.transcribe("file:///voice.m4a", options);
    const body = await new Response(mocks.fetch.mock.lastCall![1]!.body).arrayBuffer();
    return decodeSpeechUpload(new Uint8Array(body)).encoding;
  };
  try {
    expect(await uploaded(undefined, "decode")).toBe("m4a");
    expect(await uploaded(undefined, "passthrough")).toBe("float32");
    expect(await uploaded("xai", "passthrough")).toBe("m4a");
    expect(await uploaded("xai", undefined)).toBe("float32");
  } finally {
    mocks.voiceM4a = undefined;
    appAtomRegistry.reset();
  }
});

it("waits for the saved transcription choice before holding a queued recording", async () => {
  const saved = Promise.withResolvers<string | null>();
  mocks.read.mockImplementationOnce(() => saved.promise);
  appAtomRegistry.reset();
  try {
    const sentTo = { kind: "environment", environmentId: EnvironmentId.make("my-server") } as const;
    expect(resolveQueuedVoiceTranscriber(sentTo)).toEqual({ status: "wait" });
    const settled = new Promise<void>((resolve) => {
      const stop = appAtomRegistry.subscribe(queuedVoiceTranscriptionInputsAtom, (inputs) => {
        if (inputs.grantLoading) return;
        stop();
        resolve();
      });
    });
    saved.resolve(null);
    await settled;
    expect(resolveQueuedVoiceTranscriber(sentTo)).toMatchObject({ status: "unavailable" });
  } finally {
    appAtomRegistry.reset();
  }
});

it("transcribes a queued recording during a launch that does not end", async () => {
  const host = EnvironmentId.make("my-server");
  const queue = threadOutboxManager.queuedMessagesByThreadKeyAtom as unknown as Atom.Writable<
    Record<string, ReadonlyArray<{ readonly voice?: object }>>
  >;
  appAtomRegistry.reset();
  launch.settled = new Promise(() => {});
  const stop = appAtomRegistry.mount(queuedVoiceTranscriptionInputsAtom);
  try {
    appAtomRegistry.set(launchFreshAtom as unknown as Atom.Writable<boolean>, false);
    chooseVoiceDestination(host);
    appAtomRegistry.set(queue, { thread: [{}] });
    await Promise.resolve();
    expect(resolveQueuedVoiceTranscriber(undefined)).toEqual({ status: "wait" });
    expect(resolveQueuedVoiceTranscriber(null)).toEqual({ status: "wait" });

    appAtomRegistry.set(queue, { thread: [{}, { voice: {} }] });
    expect(resolveQueuedVoiceTranscriber(undefined)).toMatchObject({ status: "ready" });
    await vi.waitFor(() =>
      expect(resolveQueuedVoiceTranscriber(null)).toMatchObject({ status: "unavailable" }),
    );
  } finally {
    stop();
    launch.settled = Promise.resolve();
    appAtomRegistry.reset();
  }
});

it("transcribes a queued recording only where it was sent, once nothing else is dictating", () => {
  const host = EnvironmentId.make("my-server");
  const local = { prepare: async () => ({ locale: "en-US", transcribe: async () => "" }) };
  const localAtom = localVoiceTranscriberAtom as unknown as Atom.Writable<unknown, unknown>;
  try {
    chooseVoiceDestination(null);
    expect(resolveQueuedVoiceTranscriber(null)).toEqual({ status: "wait" });
    appAtomRegistry.set(localAtom, null);
    expect(resolveQueuedVoiceTranscriber(null)).toMatchObject({ status: "unavailable" });
    appAtomRegistry.set(localAtom, local);
    expect(resolveQueuedVoiceTranscriber(undefined)).toEqual({
      status: "ready",
      transcriber: local,
    });
    appAtomRegistry.set(dictationActiveAtom, true);
    expect(resolveQueuedVoiceTranscriber(null)).toEqual({ status: "wait" });
    appAtomRegistry.set(dictationActiveAtom, false);

    const sentTo = { kind: "environment", environmentId: host } as const;
    expect(resolveQueuedVoiceTranscriber(sentTo)).toMatchObject({
      status: "unavailable",
      message: "Your transcription choice changed. Try again to use the current one.",
    });
    chooseVoiceDestination(host);
    expect(resolveQueuedVoiceTranscriber(sentTo)).toMatchObject({ status: "ready" });
    expect(resolveQueuedVoiceTranscriber(undefined)).toMatchObject({ status: "ready" });
    expect(resolveQueuedVoiceTranscriber(null)).toEqual({ status: "ready", transcriber: local });
    expect(
      resolveQueuedVoiceTranscriber({ kind: "cloud", environmentId: host, provider: "openai" }),
    ).toMatchObject({ status: "unavailable" });

    chooseVoiceDestination(EnvironmentId.make("offline"));
    expect(
      resolveQueuedVoiceTranscriber({
        kind: "environment",
        environmentId: EnvironmentId.make("offline"),
      }),
    ).toEqual({ status: "wait" });
  } finally {
    appAtomRegistry.reset();
  }
});

it("ends a stalled upload when the connection drops, not when a permission recheck fails", async () => {
  const host = EnvironmentId.make("flaky");
  const transport = environmentSession.transportSessionAtom(host) as unknown as Atom.Writable<
    AsyncResult.AsyncResult<Option.Option<object>>,
    unknown
  >;
  const permissions = environmentSession.sessionStateAtom(host) as unknown as Atom.Writable<
    unknown,
    unknown
  >;
  const options = { signal: new AbortController().signal };
  const stalledUpload = async () => {
    mocks.fetch.mockResolvedValueOnce(Response.json({ openai: false, xai: true }));
    const recording = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
    await recording.start?.("file:///voice.m4a", options);
    const uploading = Promise.withResolvers<void>();
    const response = Promise.withResolvers<Response>();
    mocks.fetch.mockImplementationOnce(() => {
      uploading.resolve();
      return response.promise;
    });
    const transcript = recording.transcribe("file:///voice.m4a", options);
    await uploading.promise;
    return { transcript, response };
  };
  const unmount = [transport, permissions].map((atom) => appAtomRegistry.mount(atom));
  try {
    chooseVoiceDestination(host, "xai");
    const healthy = await stalledUpload();
    appAtomRegistry.set(permissions, false);
    healthy.response.resolve(Response.json({ text: "hello" }));
    await expect(healthy.transcript).resolves.toBe("hello");
    appAtomRegistry.set(permissions, true);

    const stalled = await stalledUpload();
    appAtomRegistry.set(transport, AsyncResult.success(Option.none()));
    await expect(stalled.transcript).rejects.toMatchObject({ code: "disconnected" });
  } finally {
    for (const stop of unmount) stop();
    appAtomRegistry.reset();
  }
});

it.each(["before", "after"])(
  "sends a recording whose connection dropped %s the host was checked on the next one",
  async (when) => {
    const unmount = appAtomRegistry.mount(voiceRouteAtom);
    const host = EnvironmentId.make(`flaky-host-${when}`);
    const options = { signal: new AbortController().signal };
    mocks.fetch.mockReset();
    try {
      appAtomRegistry.set(link(host), 1);
      chooseVoiceDestination(host);
      if (when === "before") mocks.fetch.mockRejectedValueOnce(new Error("network lost"));
      else mocks.fetch.mockResolvedValueOnce(readyStatus());
      const recording = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
      await expect(recording.start!("file:///voice.m4a", options)).resolves.toBeNull();
      appAtomRegistry.set(link(host), null);
      await expect(recording.transcribe("file:///voice.m4a", options)).rejects.toMatchObject({
        code: "disconnected",
      });
      appAtomRegistry.set(link(host), 2);
      if (when === "before") mocks.fetch.mockResolvedValueOnce(readyStatus());
      mocks.fetch.mockResolvedValueOnce(Response.json({ text: "kept" }));
      await expect(recording.transcribe("file:///voice.m4a", options)).resolves.toBe("kept");
      expect(new Headers(mocks.fetch.mock.lastCall![1]?.headers).get("authorization")).toBe(
        "Bearer fixture-2",
      );
    } finally {
      unmount();
      appAtomRegistry.reset();
    }
  },
);
