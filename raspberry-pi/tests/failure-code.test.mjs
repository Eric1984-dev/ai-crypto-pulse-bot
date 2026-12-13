import test from "node:test";
import assert from "node:assert/strict";
import {
  composeFailureCode,
  describeFailure,
  findFailureOperationName
} from "../src/services/failure-code.mjs";

function wrapped(code, cause, extra = {}) {
  return Object.assign(new Error("wrapper", { cause }), { code, ...extra });
}

test("composeFailureCode appends the PostgreSQL cause to the outer code", () => {
  assert.equal(
    composeFailureCode(wrapped("POSTGRES_READ_FAILED", new Error("Query read timeout"))),
    "POSTGRES_READ_FAILED__POSTGRES_QUERY_TIMEOUT"
  );
  assert.equal(
    composeFailureCode(wrapped("AI_DECISION_WRITE_FAILED", new Error("Query read timeout"))),
    "AI_DECISION_WRITE_FAILED__POSTGRES_QUERY_TIMEOUT"
  );
});

test("an explicit PostgreSQL cause code takes precedence over heuristics", () => {
  const cause = Object.assign(new Error("snapshot refresh"), {
    code: "POSTGRES_QUERY_TIMEOUT"
  });
  assert.equal(
    composeFailureCode(wrapped("RUNTIME_CYCLE_FAILED", cause)),
    "RUNTIME_CYCLE_FAILED__POSTGRES_QUERY_TIMEOUT"
  );
});

test("composeFailureCode keeps the outer code when no distinct cause is known", () => {
  assert.equal(composeFailureCode(wrapped("POSTGRES_READ_FAILED", new Error("boom"))),
    "POSTGRES_READ_FAILED");
  assert.equal(composeFailureCode(wrapped("AI_DECISION_ID_COLLISION")),
    "AI_DECISION_ID_COLLISION");
  assert.equal(composeFailureCode(new Error("plain")), "AI_ANALYSIS_FAILED");
  assert.equal(composeFailureCode("not an error", "FALLBACK_CODE"), "FALLBACK_CODE");
});

test("composed failure codes always satisfy the persisted code contract", () => {
  const codes = [
    composeFailureCode(wrapped("POSTGRES_READ_FAILED", new Error("Query read timeout"))),
    composeFailureCode(wrapped("A".repeat(60), new Error("Query read timeout"))),
    composeFailureCode(wrapped("RUNTIME_CYCLE_FAILED",
      Object.assign(new Error("x"), { code: "ECONNRESET" })))
  ];
  for (const code of codes) {
    assert.match(code, /^[A-Z0-9_]{1,64}$/);
  }
  assert.equal(codes[1], "A".repeat(60));
});

test("failure descriptions expose operation and cause without raw messages", () => {
  const error = wrapped(
    "AI_DECISION_WRITE_FAILED",
    new Error("Query read timeout password=secret"),
    { operationName: "ai_decision_batch" }
  );
  assert.equal(findFailureOperationName(error), "ai_decision_batch");
  const description = describeFailure(error);
  assert.equal(description.operationName, "ai_decision_batch");
  assert.equal(description.failureCode, "AI_DECISION_WRITE_FAILED__POSTGRES_QUERY_TIMEOUT");
  assert.equal(JSON.stringify(description).includes("secret"), false);
});
