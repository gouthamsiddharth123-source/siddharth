import test from "node:test";
import assert from "node:assert/strict";
import { isBuildAllowedInRoom } from "../server/build-room-validation.js";

test("Build Lab edits are allowed only in World 7 rooms", () => {
  assert.equal(isBuildAllowedInRoom("creator-room-w7"), true);
  assert.equal(isBuildAllowedInRoom("private-room-w7"), true);
  assert.equal(isBuildAllowedInRoom("friends-w0"), false);
  assert.equal(isBuildAllowedInRoom("friends-w2"), false);
  assert.equal(isBuildAllowedInRoom("friends"), false);
  assert.equal(isBuildAllowedInRoom("friends-w70"), false);
  assert.equal(isBuildAllowedInRoom(null), false);
});
