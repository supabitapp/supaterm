export const codexPeer = `
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const home = process.env.CODEX_HOME;
const auth = join(home, "auth.json");
if (process.argv[2] === "login") {
  mkdirSync(home, { recursive: true });
  writeFileSync(auth, "{}");
  process.exit(0);
}
if (process.argv.includes("--version")) {
  console.log("codex-cli 0.156.1");
  process.exit(0);
}
if (!existsSync(home)) {
  process.stderr.write("CODEX_HOME does not exist");
  process.exit(1);
}
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line);
  if (id === undefined) continue;
  const signedIn = existsSync(auth);
  const result = method === "initialize" ? {
    userAgent: "codex/0.156.1", codexHome: home, platformFamily: "unix", platformOs: "linux",
  } : method === "account/read" ? {
    account: signedIn ? { type: "apiKey" } : null,
    requiresOpenaiAuth: true,
  } : method === "model/list" ? {
    data: signedIn ? [{
      id: "gpt-test", model: "gpt-test", displayName: "Test model", description: "Test model",
      hidden: false, isDefault: true, defaultReasoningEffort: "medium",
      supportedReasoningEfforts: [{ reasoningEffort: "medium", description: "Medium" }],
    }] : [], nextCursor: null,
  } : method === "skills/list" ? { data: [] } : undefined;
  console.log(JSON.stringify(result === undefined
    ? { id, error: { code: -32601, message: "Method not found" } }
    : { id, result }));
}
`;
