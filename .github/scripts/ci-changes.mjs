import * as NodeFS from "node:fs";
import { affectedChecks, readWorkspace } from "../../scripts/lib/changed-packages.ts";

const files = NodeFS.readFileSync(0, "utf8").split("\0").filter(Boolean);
const { jobs } = affectedChecks(files, readWorkspace());
for (const [key, value] of Object.entries(jobs)) console.log(`${key}=${value}`);
