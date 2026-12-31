import test from "node:test";
import assert from "node:assert/strict";
import { isRaceStateAllowed } from "../server/race-validation.js";
import { getRaceTrackPosition } from "../server/race-track.js";

const initial = { position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 };

test("race validation accepts a valid start state and rejects forged starts", () => {
  assert.equal(isRaceStateAllowed(null, initial, 1000), true);
  assert.equal(isRaceStateAllowed(null, { ...initial, progress: 0.5 }, 1000), false);
  assert.equal(isRaceStateAllowed(null, { ...initial, laps: 1 }, 1000), false);
  assert.equal(isRaceStateAllowed(null, { ...initial, speed: 8 }, 1000), false);
});

test("race validation accepts plausible progress and rejects excessive progress", () => {
  const previous = { ...initial, speed: 20, updatedAt: 1000 };
  assert.equal(isRaceStateAllowed(previous, { ...initial, speed: 20, progress: 0.015 }, 1200), true);
  assert.equal(isRaceStateAllowed(previous, { ...initial, speed: 20, progress: 0.5 }, 1200), false);
});

test("race validation rejects lap rollback, skipped laps and excessive lane changes", () => {
  const previous = { position: getRaceTrackPosition(0, 0), progress: 0.9, lane: 0, speed: 10, laps: 2, updatedAt: 1000 };
  assert.equal(isRaceStateAllowed(previous, { ...previous, progress: 0.01, laps: 1 }, 1500), false);
  assert.equal(isRaceStateAllowed(previous, { ...previous, progress: 0.01, laps: 4 }, 1500), false);
  assert.equal(isRaceStateAllowed(previous, { ...previous, progress: 0.91, lane: 3 }, 1100), false);
});

test("race validation permits a single plausible lap wrap", () => {
  const previous = { position: getRaceTrackPosition(0, 0), progress: 0.99, lane: 0, speed: 10, laps: 0, updatedAt: 1000 };
  assert.equal(isRaceStateAllowed(previous, { ...previous, progress: 0.005, laps: 1 }, 1400), true);
});

test("race validation fails closed on malformed state", () => {
  assert.equal(isRaceStateAllowed({ progress: 0, lane: 0, speed: 0, laps: 0, updatedAt: NaN }, initial, 1000), false);
  assert.equal(isRaceStateAllowed(null, { ...initial, speed: Infinity }, 1000), false);
  assert.equal(isRaceStateAllowed(null, initial, Infinity), false);
});

test("race validation rejects position teleports between otherwise plausible updates", () => {
  const previous = { ...initial, speed: 20, updatedAt: 1000 };
  assert.equal(isRaceStateAllowed(previous, { ...initial, speed: 20, position: { x: 6, y: 7.5, z: 38 }, progress: 0.005 }, 1100), true);
  assert.equal(isRaceStateAllowed(previous, { ...initial, speed: 20, position: { x: 100, y: 7.5, z: 38 }, progress: 0.005 }, 1100), false);
});

test("race validation fails closed when a prior position is missing or malformed", () => {
  const previous = { progress: 0, lane: 0, speed: 0, laps: 0, updatedAt: 1000 };
  assert.equal(isRaceStateAllowed(previous, initial, 1100), false);
  assert.equal(isRaceStateAllowed({ ...previous, position: { x: 0, y: NaN, z: 0 } }, initial, 1100), false);
});

test("race progress is limited by accepted vehicle speed", () => {
  const stopped = { ...initial, updatedAt: 1000 };
  assert.equal(isRaceStateAllowed(stopped, { ...initial, progress: 0.01 }, 2000), false);
  assert.equal(isRaceStateAllowed(stopped, { ...initial, speed: 20, progress: 0.07 }, 2000), true);
  const moving = { ...initial, speed: 10, updatedAt: 1000 };
  assert.equal(isRaceStateAllowed(moving, { ...initial, speed: 10, progress: 0.04 }, 1200), false);
});

test("track position helper follows the visible loop and lane offset", () => {
  const center = getRaceTrackPosition(0.25, 0);
  const lane = getRaceTrackPosition(0.25, 2);
  assert.ok(Math.hypot(lane.x - center.x, lane.z - center.z) > 1.9);
  assert.equal(lane.y, center.y);
});

test("race validation rejects updates while the server clock is behind the accepted state", () => {
  const previous = { ...initial, speed: 0, updatedAt: 5000 };
  assert.equal(isRaceStateAllowed(previous, { ...initial, progress: 0.001 }, 4000), false);
  assert.equal(isRaceStateAllowed(previous, { ...initial, progress: 0 }, 5000), true);
  assert.equal(isRaceStateAllowed(previous, { ...initial, progress: 0 }, 5001), true);
});

test("race validation rejects server clock rollback", () => {
  const previous = { ...initial, speed: 10, updatedAt: 2000 };
  assert.equal(isRaceStateAllowed(previous, { ...initial, speed: 10, progress: 0.001 }, 1000), false);
});
