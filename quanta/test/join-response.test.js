import test from "node:test";
import assert from "node:assert/strict";
import { isExpectedJoinResponse } from "../src/join-response.js";

test("join responses are accepted only for the currently requested room", () => {
  assert.equal(isExpectedJoinResponse("friends-w0", "friends-w0"), true);
  assert.equal(isExpectedJoinResponse("friends-w1", "friends-w0"), false);
  assert.equal(isExpectedJoinResponse("friends-w1", "friends-w1"), true);
});

test("join response matching rejects missing and malformed room names", () => {
  for (const requested of [null, undefined, "", 42, {}]) {
    assert.equal(isExpectedJoinResponse(requested, "friends-w0"), false);
  }
  for (const response of [null, undefined, "", 42, {}, "friends-w0 "]) {
    assert.equal(isExpectedJoinResponse("friends-w0", response), false);
  }
});
