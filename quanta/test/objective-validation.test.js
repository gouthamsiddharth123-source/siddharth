import test from "node:test";
import assert from "node:assert/strict";
import { isObjectiveAllowedInRoom } from "../server/objective-validation.js";

test("objective keys must match the world's room suffix", () => {
  assert.equal(isObjectiveAllowedInRoom("world0:crystal:0", "friends-w0"), true);
  assert.equal(isObjectiveAllowedInRoom("world6:core:5", "private-room-w6"), true);
  assert.equal(isObjectiveAllowedInRoom("world0:crystal:0", "friends-w1"), false);
  assert.equal(isObjectiveAllowedInRoom("world2:crystal:0", "friends-w2"), false);
  assert.equal(isObjectiveAllowedInRoom("world0:crystal:8", "friends-w0"), false);
  assert.equal(isObjectiveAllowedInRoom("world0:crystal:0", "friends"), false);
  assert.equal(isObjectiveAllowedInRoom(null, "friends-w0"), false);
});
