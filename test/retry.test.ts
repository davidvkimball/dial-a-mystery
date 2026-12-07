import { test } from "node:test";
import assert from "node:assert/strict";
import { retryable } from "../src/claude.ts";

test("retries overloads, including ones that arrive inside a stream with no status", () => {
  assert.equal(retryable({ status: 529 }), true);
  assert.equal(retryable({ status: 503 }), true);
  assert.equal(retryable({ status: 429 }), true);
  assert.equal(retryable({ name: "APIError", status: undefined, error: { type: "error", error: { type: "overloaded_error" } } }), true);
  assert.equal(retryable({ name: "APIError", type: "overloaded_error" }), true);
  assert.equal(retryable({ status: 400 }), false);
  assert.equal(retryable({ name: "APIError", error: { type: "error", error: { type: "invalid_request_error" } } }), false);
  assert.equal(retryable({ name: "AbortError" }), false);
  assert.equal(retryable(null), false);
});
