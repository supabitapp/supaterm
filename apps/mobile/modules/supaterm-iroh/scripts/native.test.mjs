import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { sourceHash } from "./native.cjs";

it("shares Iroh inputs across checkouts and ignores generated libraries", () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "iroh-inputs-"));
  try {
    const files = [
      "native/iroh/Cargo.toml",
      "native/iroh/Cargo.lock",
      "native/iroh/src/pair/words.txt",
      "native/iroh/src/lib.rs",
      "apps/mobile/modules/supaterm-iroh/Sources/SupatermIrohFFI/supaterm_iroh.h",
      "apps/mobile/modules/supaterm-iroh/scripts/build-native.sh",
    ];
    const first = NodePath.join(root, "first");
    const second = NodePath.join(root, "second");
    for (const file of files) {
      const source = NodePath.join(first, file);
      NodeFS.mkdirSync(NodePath.dirname(source), { recursive: true });
      NodeFS.writeFileSync(source, file);
    }
    NodeFS.cpSync(first, second, { recursive: true });
    const vendor = NodePath.join(second, "apps/mobile/modules/supaterm-iroh/Vendor");
    NodeFS.mkdirSync(vendor);
    NodeFS.writeFileSync(NodePath.join(vendor, "lib.a"), "generated");
    const expected = sourceHash(first);
    expect(sourceHash(second)).toBe(expected);
    for (const file of files) {
      const source = NodePath.join(second, file);
      NodeFS.appendFileSync(source, "changed");
      expect(sourceHash(second), file).not.toBe(expected);
      NodeFS.writeFileSync(source, file);
    }
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});
