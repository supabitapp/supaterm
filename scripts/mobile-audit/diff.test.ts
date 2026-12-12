import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { AuditCaptureSchema, AuditPayloadSchema, diffAuditCaptures } from "./diff.ts";

const decodePayload = Schema.decodeUnknownSync(AuditPayloadSchema);
const decodeCapture = Schema.decodeUnknownSync(AuditCaptureSchema);

it("keeps native iOS warnings without element references in saved audit comparisons", () => {
  const warning = {
    source: "native",
    kind: "native",
    severity: "warning",
    platform: "ios",
    auditType: "elementDetection",
    description: "Text is missing from the accessibility tree.",
  };
  const payload = decodePayload({ findings: [warning] });
  const after = decodeCapture({
    ...payload,
    screen: "pairing-options",
    platform: "ios",
    pixelDensity: 2,
  });
  const diff = diffAuditCaptures({ before: { ...after, findings: [] }, after });
  expect(diff.regressions).toEqual([
    { kind: "native", severity: "warning", role: warning.auditType, label: warning.description },
  ]);
});
