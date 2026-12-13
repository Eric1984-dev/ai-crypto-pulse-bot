import test from "node:test";
import assert from "node:assert/strict";
import {
  queryReadOnly,
  RepositoryUnavailableError
} from "../src/repositories/postgres-read.mjs";

test("failed read logs a safe operation name and elapsed duration", async () => {
  const logs = [];
  const pool = {
    async connect() {
      return {
        async query(sql) {
          if (sql === "SELECT private_value") {
            throw Object.assign(new Error("private query details"), {
              code: "POSTGRES_QUERY_TIMEOUT"
            });
          }
          return { rows: [] };
        },
        release() {}
      };
    }
  };

  await assert.rejects(queryReadOnly(pool, "SELECT private_value", ["secret"], {
    logger: { error: (message) => logs.push(JSON.parse(message)) },
    operationName: "ai_analysis_candles_1h_batch_4"
  }), (error) => error instanceof RepositoryUnavailableError
    && error.operationName === "ai_analysis_candles_1h_batch_4");

  assert.equal(logs.length, 1);
  assert.equal(logs[0].event, "postgres_read_api_failed");
  assert.equal(logs[0].operationName, "ai_analysis_candles_1h_batch_4");
  assert.ok(Number.isInteger(logs[0].durationMs));
  assert.doesNotMatch(JSON.stringify(logs[0]), /private_value|private query details|secret/);
});

test("read operation names reject unsafe values before acquiring a connection", async () => {
  let connectionAttempts = 0;
  const pool = {
    async connect() {
      connectionAttempts += 1;
      throw new Error("should not connect");
    }
  };

  await assert.rejects(queryReadOnly(pool, "SELECT 1", [], {
    operationName: "analytics decision summary"
  }), TypeError);
  assert.equal(connectionAttempts, 0);
});
