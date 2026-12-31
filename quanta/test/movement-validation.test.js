import test from "node:test";
import assert from "node:assert/strict";
import { isMovementWithinAllowance } from "../server/movement-validation.js";

test("movement allowance accepts normal movement within elapsed-time budget", () => {
  assert.equal(isMovementWithinAllowance({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, 0.3), true);
});

test("movement allowance rejects teleport-sized and vertical jumps", () => {
  const origin = { x: 0, y: 0, z: 0 };
  assert.equal(isMovementWithinAllowance(origin, { x: 100, y: 0, z: 0 }, 0.1), false);
  assert.equal(isMovementWithinAllowance(origin, { x: 0, y: 20, z: 0 }, 0.1), false);
});

test("movement allowance fails closed for invalid coordinates and elapsed time", () => {
  const origin = { x: 0, y: 0, z: 0 };
  assert.equal(isMovementWithinAllowance(origin, { x: Infinity, y: 0, z: 0 }, 1), false);
  assert.equal(isMovementWithinAllowance(origin, { x: 1, y: 0, z: 0 }, -0.1), false);
  assert.equal(isMovementWithinAllowance(origin, { x: 1, y: 0, z: 0 }, 2.1), false);
  assert.equal(isMovementWithinAllowance(null, origin, 1), false);
});

test("spawn grace is a one-time allowance that can be disabled", () => {
  const origin = { x: 0, y: 0, z: 0 };
  assert.equal(isMovementWithinAllowance(origin, { x: 2, y: 0, z: 0 }, 0, 35, 2.5), true);
  assert.equal(isMovementWithinAllowance(origin, { x: 2, y: 0, z: 0 }, 0, 35, 0), false);
  assert.equal(isMovementWithinAllowance(origin, { x: 10, y: 0, z: 0 }, 0.3, 35, 0), true);
  assert.equal(isMovementWithinAllowance(origin, { x: 11, y: 0, z: 0 }, 0.3, 35, 0), false);
});
