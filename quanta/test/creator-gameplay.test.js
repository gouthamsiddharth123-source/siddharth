import test from "node:test";
import assert from "node:assert/strict";
import { createCreatorPlaytestMotion, getCreatorPlaytestMotionPosition } from "../src/creator-gameplay.js";

test("moving platform follows a bounded horizontal sinusoidal route", () => {
  const base = { x: 0, y: 2, z: -4 };
  assert.deepEqual(getCreatorPlaytestMotionPosition(base, 0, { axis: "x", amplitude: 3, frequency: 1 }), base);
  assert.ok(Math.abs(getCreatorPlaytestMotionPosition(base, Math.PI / 2, { axis: "x", amplitude: 3, frequency: 1 }).x - 3) < 1e-10);
  assert.equal(getCreatorPlaytestMotionPosition(base, Math.PI / 2, { axis: "x", amplitude: 3, frequency: 1 }).y, 2);
});

test("motion is deterministic, respects the selected axis, and clamps to world bounds", () => {
  const base = { x: 39, y: 1, z: 0 };
  const first = getCreatorPlaytestMotionPosition(base, 2, { axis: "x", amplitude: 8, frequency: 1, bounds: 40 });
  assert.deepEqual(first, getCreatorPlaytestMotionPosition(base, 2, { axis: "x", amplitude: 8, frequency: 1, bounds: 40 }));
  assert.ok(first.x <= 40);
  assert.equal(first.y, 1);
  assert.equal(first.z, 0);
});

test("creator motion rejects malformed and excessive settings", () => {
  assert.equal(getCreatorPlaytestMotionPosition(null, 1), null);
  assert.equal(getCreatorPlaytestMotionPosition({ x: 0, y: 1, z: 0 }, Number.NaN), null);
  assert.equal(getCreatorPlaytestMotionPosition({ x: 0, y: 1, z: 0 }, 1, { axis: "w" }), null);
  assert.equal(getCreatorPlaytestMotionPosition({ x: 0, y: 1, z: 0 }, 1, { amplitude: 20 }), null);
  assert.equal(getCreatorPlaytestMotionPosition({ x: 0, y: 1, z: 0 }, 1, { frequency: 5 }), null);
});

test("moving platform and moving hazard presets are selected by explicit object type and name", () => {
  const platform = { userData: { type: "box", name: "Moving Platform" }, position: { x: 1, y: 2, z: 3 } };
  const hazard = { userData: { type: "hazard", name: "Moving Hazard" }, position: { x: -1, y: 0.1, z: 4 } };
  assert.deepEqual(createCreatorPlaytestMotion(platform, 0), {
    origin: { x: 1, y: 2, z: 3 }, axis: "x", amplitude: 3, frequency: 0.85, phase: 0
  });
  assert.deepEqual(createCreatorPlaytestMotion(hazard, 1), {
    origin: { x: -1, y: 0.1, z: 4 }, axis: "z", amplitude: 4, frequency: 1.15, phase: 0.7
  });
  assert.equal(createCreatorPlaytestMotion({ userData: { type: "box", name: "Static Platform" }, position: { x: 0, y: 1, z: 0 } }), null);
  assert.equal(createCreatorPlaytestMotion(null), null);
});
