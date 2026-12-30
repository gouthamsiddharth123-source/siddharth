import test from "node:test";
import assert from "node:assert/strict";
import { getRaceTrackPosition, isRacePositionOnTrack } from "../server/race-track.js";

test("Sky Racers track helper matches the start line", () => {
  const start = getRaceTrackPosition(0, 0);
  assert.deepEqual(start, { x: 0, y: 7.5, z: 38 });
  assert.equal(isRacePositionOnTrack(start, 0, 0), true);
});

test("Sky Racers track helper accepts legal lane offsets and bobbing", () => {
  const expected = getRaceTrackPosition(0.25, 2);
  assert.equal(isRacePositionOnTrack({ ...expected, y: expected.y + 0.08 }, 0.25, 2), true);
  assert.equal(isRacePositionOnTrack(getRaceTrackPosition(0.25, -3.3), 0.25, -3.3), true);
});

test("Sky Racers track helper rejects off-track and vertical positions", () => {
  const expected = getRaceTrackPosition(0.4, 0);
  assert.equal(isRacePositionOnTrack({ ...expected, x: expected.x + 8 }, 0.4, 0), false);
  assert.equal(isRacePositionOnTrack({ ...expected, y: expected.y + 2 }, 0.4, 0), false);
});

test("Sky Racers track helper fails closed for malformed progress and coordinates", () => {
  assert.equal(isRacePositionOnTrack({ x: 0, y: 0, z: 0 }, 1, 0), false);
  assert.equal(isRacePositionOnTrack({ x: NaN, y: 0, z: 0 }, 0, 0), false);
  assert.equal(isRacePositionOnTrack({ x: 0, y: 0, z: 0 }, 0, Infinity), false);
  assert.throws(() => getRaceTrackPosition(-0.1, 0), TypeError);
});

test("Sky Racers track helper rejects invalid lane offsets and unsafe tolerances", () => {
  const position = getRaceTrackPosition(0.2, 0);
  assert.equal(isRacePositionOnTrack(position, 0.2, 3.31), false);
  assert.equal(isRacePositionOnTrack(position, 0.2, -3.31), false);
  assert.equal(isRacePositionOnTrack(position, 0.2, 0, 3.01), false);
  assert.equal(isRacePositionOnTrack(position, 0.2, 0, 3), true);
});
