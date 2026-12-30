import test from "node:test";
import assert from "node:assert/strict";
import { isMovementAllowedInRoom } from "../server/movement-room-validation.js";

test("standard movement is disabled in Sky Racers rooms", () => {
  assert.equal(isMovementAllowedInRoom("friends-w0"), true);
  assert.equal(isMovementAllowedInRoom("creator-room-w7"), true);
  assert.equal(isMovementAllowedInRoom("race-room-w2"), false);
  assert.equal(isMovementAllowedInRoom("private-w2"), false);
  assert.equal(isMovementAllowedInRoom("private-w20"), true);
  assert.equal(isMovementAllowedInRoom(null), false);
});
