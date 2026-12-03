import assert from "node:assert/strict";
import test from "node:test";
import { createStrategyFingerprint } from "../src/services/strategy-fingerprint.mjs";

test("strategy fingerprint is a stable SHA-256 digest of loaded source", async () => {
  const fingerprint = await createStrategyFingerprint(async (sourceUrl) =>
    `source:${sourceUrl.pathname}`);
  const repeated = await createStrategyFingerprint(async (sourceUrl) =>
    `source:${sourceUrl.pathname}`);
  const changed = await createStrategyFingerprint(async (sourceUrl) =>
    `changed:${sourceUrl.pathname}`);

  assert.match(fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(repeated, fingerprint);
  assert.notEqual(changed, fingerprint);
});
