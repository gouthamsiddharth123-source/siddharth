import test from "node:test";
import assert from "node:assert/strict";
import { consumeActionRateLimit } from "../server/action-rate-limit.js";

test("action rate limit allows the configured number and rejects excess actions", () => {
  const client = {};
  for (let i = 0; i < 12; i += 1) assert.equal(consumeActionRateLimit(client, 1000), true);
  assert.equal(consumeActionRateLimit(client, 1000), false);
});

test("action rate limit resets after its window and on clock rollback", () => {
  const client = {};
  assert.equal(consumeActionRateLimit(client, 2000, 2, 1000), true);
  assert.equal(consumeActionRateLimit(client, 2000, 2, 1000), true);
  assert.equal(consumeActionRateLimit(client, 2999, 2, 1000), false);
  assert.equal(consumeActionRateLimit(client, 3000, 2, 1000), true);
  assert.equal(consumeActionRateLimit(client, 1500, 2, 1000), true);
});

test("invalid clients and limits fail closed", () => {
  assert.equal(consumeActionRateLimit(null), false);
  assert.equal(consumeActionRateLimit({}, 0, 0), false);
  assert.equal(consumeActionRateLimit({}, NaN), false);
});
