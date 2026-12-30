import test from "node:test";
import assert from "node:assert/strict";
import { isRaceAllowedInRoom } from "../server/race-room-validation.js";

test("Sky Racers is allowed only in world-two rooms", () => {
  assert.equal(isRaceAllowedInRoom("public-room-w2"), true);
  assert.equal(isRaceAllowedInRoom("private-room-w2"), true);
  assert.equal(isRaceAllowedInRoom("public-room-w1"), false);
  assert.equal(isRaceAllowedInRoom("public-room-w0"), false);
  assert.equal(isRaceAllowedInRoom("public-room"), false);
  assert.equal(isRaceAllowedInRoom("public-room-w20"), false);
  assert.equal(isRaceAllowedInRoom(null), false);
});
