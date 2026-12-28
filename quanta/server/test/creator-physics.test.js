import test from "node:test";
import assert from "node:assert/strict";
import { clampPlayCameraDistance, findSpawnHeight } from "../../src/creator-physics.js";

test("spawn height chooses the nearby platform surface under a marker", () => {
  const platforms = [
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, top: 2.15 },
    { minX: 8, maxX: 12, minZ: -2, maxZ: 2, top: 4 }
  ];
  assert.equal(findSpawnHeight(0, 0, 1, platforms), 2.15);
});

test("spawn height chooses the closest platform when stacked surfaces overlap", () => {
  const platforms = [
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, top: 0.5 },
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, top: 2.1 },
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, top: 3.5 }
  ];
  assert.equal(findSpawnHeight(0, 0, 2, platforms), 2.1);
});

test("spawn height ignores distant, out-of-range and malformed platforms", () => {
  const platforms = [
    { minX: 3, maxX: 5, minZ: 3, maxZ: 5, top: 1 },
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, top: 9 },
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, top: NaN },
    null
  ];
  assert.equal(findSpawnHeight(0, 0, 1, platforms), 0);
});

test("spawn height uses the higher surface for an equal-distance tie", () => {
  const platforms = [
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, top: 0 },
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, top: 2 }
  ];
  assert.equal(findSpawnHeight(0, 0, 1, platforms), 2);
});

test("spawn height safely falls back for invalid inputs", () => {
  assert.equal(findSpawnHeight(NaN, 0, 1, []), 0);
  assert.equal(findSpawnHeight(0, 0, 1, null), 0);
  assert.equal(findSpawnHeight(0, 0, 1, [{ minX: 1, maxX: -1, minZ: 0, maxZ: 1, top: 1 }]), 0);
});


test("playtest camera zoom stays within safe near and far distances", () => {
  assert.equal(clampPlayCameraDistance(2), 4);
  assert.equal(clampPlayCameraDistance(7), 7);
  assert.equal(clampPlayCameraDistance(28), 14);
});

test("playtest camera zoom uses a safe default for invalid values", () => {
  assert.equal(clampPlayCameraDistance(NaN), 7);
  assert.equal(clampPlayCameraDistance(Infinity), 7);
  assert.equal(clampPlayCameraDistance("8"), 7);
});

test("playtest camera zoom supports a validated custom range", () => {
  assert.equal(clampPlayCameraDistance(9, { minimum: 6, maximum: 10, fallback: 8 }), 9);
  assert.equal(clampPlayCameraDistance(3, { minimum: 6, maximum: 10, fallback: 8 }), 6);
  assert.equal(clampPlayCameraDistance(12, { minimum: 6, maximum: 10, fallback: 8 }), 10);
  assert.equal(clampPlayCameraDistance(12, { minimum: 11, maximum: 10, fallback: 8 }), 7);
});
