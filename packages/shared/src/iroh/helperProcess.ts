// @effect-diagnostics nodeBuiltinImport:off - spawns and reads the native transport helper.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeReadline from "node:readline";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { createIrohHelperClient, type IrohHelperClient } from "./helperClient.ts";
import { IrohEvent } from "./protocol.ts";

const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(IrohEvent));

/**
 * Runs the helper as a child process. Secrets reach it on stdin only, and it
 * exits when stdin closes, so it never outlives this process.
 */
export function spawnIrohHelper(input: {
  readonly binaryPath: string;
  readonly log?: (line: string) => void;
  readonly logFilter?: string;
}): IrohHelperClient {
  return createIrohHelperClient(({ onEvent, onExit }) => {
    const { SUPATERM_IROH_LOG: _inherited, ...environment } = process.env;
    const child = NodeChildProcess.spawn(input.binaryPath, [], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env:
        input.logFilter === undefined
          ? environment
          : { ...environment, SUPATERM_IROH_LOG: input.logFilter },
    });
    let exited = false;
    const exit = () => {
      if (exited) return;
      exited = true;
      onExit();
    };
    child.once("error", exit);
    child.once("exit", exit);
    child.stdin.on("error", exit);
    NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
      // An event this build does not know is one a newer helper added.
      Option.map(decodeEvent(line), onEvent);
    });
    NodeReadline.createInterface({ input: child.stderr }).on("line", (line) => input.log?.(line));
    return {
      send: (command) => {
        child.stdin.write(`${JSON.stringify(command)}\n`);
      },
      close: () => {
        child.stdin.end();
      },
    };
  }, NodeCrypto.randomUUID);
}
