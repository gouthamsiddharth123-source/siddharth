import test from "node:test";
import assert from "node:assert/strict";
import { normalizeObjectiveSnapshot, normalizeBuildSnapshot } from "../src/room-snapshot.js";

test("objective snapshots filter malformed and duplicate keys and enforce a bound", () => {
  assert.deepEqual(normalizeObjectiveSnapshot(["star-1", "star-1", "__proto__", null, "goal:finish"]), ["star-1", "goal:finish"]);
  assert.deepEqual(normalizeObjectiveSnapshot(null), []);
  assert.equal(normalizeObjectiveSnapshot(Array.from({ length: 200 }, (_, i) => "key-" + i)).length, 128);
});

test("Build Lab snapshots accept only bounded, unique primitive blocks", () => {
  const valid = { id: "block_0001", x: 1, y: 0.45, z: -2, shape: 2, colour: 4 };
  const blocks = normalizeBuildSnapshot([
    valid, valid,
    { ...valid, id: "bad-id" },
    { ...valid, id: "block_0002", x: 38 },
    { ...valid, id: "block_0003", shape: 3 },
    null, []
  ]);
  assert.deepEqual(blocks, [valid]);
  assert.deepEqual(normalizeBuildSnapshot({}), []);
});

test("Build Lab snapshot size is capped at the room block limit", () => {
  const blocks = Array.from({ length: 80 }, (_, i) => ({
    id: "block_" + String(i).padStart(4, "0"),
    x: i % 30, y: 1, z: 0, shape: 0, colour: 0
  }));
  assert.equal(normalizeBuildSnapshot(blocks).length, 48);
});
