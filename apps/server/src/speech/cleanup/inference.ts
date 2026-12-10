// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - ONNX inference runs on a worker thread outside the Effect runtime.
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";
import { OUTPUTS } from "./config.ts";

const LOAD_TIMEOUT_MS = 30_000;

type FromWorker =
  | { readonly type: "ready" }
  | { readonly type: "failed"; readonly message: string }
  | { readonly type: "result"; readonly id: number; readonly heads: Float32Array[] }
  | { readonly type: "error"; readonly id: number; readonly message: string };

// Inline source runs from bundles, asar archives and single-executable builds without module files.
const workerSource = `
const { parentPort, workerData } = require("node:worker_threads");
const { pathToFileURL } = require("node:url");
const message = (error) => String((error && error.message) || error);
(async () => {
  const ort = await import(pathToFileURL(workerData.entry).href);
  ort.env.wasm.numThreads = workerData.threads;
  ort.env.wasm.wasmPaths = pathToFileURL(workerData.wasmDirectory).href;
  const session = await ort.InferenceSession.create(workerData.model);
  parentPort.postMessage({ type: "ready" });
  parentPort.on("message", async ({ id, ids }) => {
    try {
      const shape = [1, ids.length];
      const outputs = await session.run({
        input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), shape),
        attention_mask: new ort.Tensor("int64", new BigInt64Array(ids.length).fill(1n), shape),
      });
      const heads = workerData.outputs.map((name) => outputs[name].data.slice());
      parentPort.postMessage({ type: "result", id, heads }, heads.map((head) => head.buffer));
    } catch (error) {
      parentPort.postMessage({ type: "error", id, message: message(error) });
    }
  });
})().catch((error) => parentPort.postMessage({ type: "failed", message: message(error) }));
`;

const runtimeDirectory = () => {
  const packageJson = NodeModule.findPackageJSON("onnxruntime-web", import.meta.url);
  if (!packageJson) throw new Error("The ONNX runtime package is unavailable.");
  return NodePath.join(NodePath.dirname(packageJson), "dist");
};

export type CleanupInference = {
  /** One window's five heads, each `[tokens × width]`. */
  readonly run: (ids: readonly number[]) => Promise<Float32Array[]>;
  readonly close: () => Promise<void>;
};

export function openCleanupInference(
  modelPath: string,
  onExit: () => void,
): Promise<CleanupInference> {
  const directory = runtimeDirectory();
  const worker = new NodeWorkerThreads.Worker(workerSource, {
    eval: true,
    workerData: {
      entry: NodePath.join(directory, "ort.node.min.mjs"),
      // Its WASM threads load these as real files, which Electron unpacks beside the asar.
      wasmDirectory: `${directory.replace(/\.asar([\\/])/g, ".asar.unpacked$1")}${NodePath.sep}`,
      model: modelPath,
      outputs: OUTPUTS,
      threads: Math.min(4, Math.max(1, Math.floor(NodeOS.availableParallelism() / 2))),
    },
  });
  worker.unref();
  const pending = new Map<
    number,
    { resolve: (heads: Float32Array[]) => void; reject: (error: Error) => void }
  >();
  let nextId = 0;
  let failure: Error | undefined;
  const fail = (error: Error) => {
    failure ??= error;
    for (const request of pending.values()) request.reject(failure);
    pending.clear();
  };
  const inference: CleanupInference = {
    run: (ids) =>
      new Promise((resolve, reject) => {
        if (failure) {
          reject(failure);
          return;
        }
        const id = nextId++;
        pending.set(id, { resolve, reject });
        const tokens = Int32Array.from(ids);
        worker.postMessage({ id, ids: tokens }, [tokens.buffer]);
      }),
    close: async () => {
      fail(new Error("The cleanup model was unloaded."));
      await worker.terminate();
    },
  };
  return new Promise((resolve, reject) => {
    const stalled = setTimeout(() => void worker.terminate(), LOAD_TIMEOUT_MS);
    worker.on("message", (message: FromWorker) => {
      switch (message.type) {
        case "ready":
          clearTimeout(stalled);
          resolve(inference);
          return;
        case "failed":
          fail(new Error(message.message));
          reject(failure);
          void worker.terminate();
          return;
        case "result":
          pending.get(message.id)?.resolve(message.heads);
          pending.delete(message.id);
          return;
        case "error":
          pending.get(message.id)?.reject(new Error(message.message));
          pending.delete(message.id);
      }
    });
    worker.on("error", (error) => {
      fail(error);
      reject(error);
    });
    worker.on("exit", () => {
      clearTimeout(stalled);
      fail(new Error("The cleanup model stopped."));
      reject(failure);
      onExit();
    });
  });
}
