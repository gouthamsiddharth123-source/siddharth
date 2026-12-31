import test from "node:test";
import assert from "node:assert/strict";
import {
  createRemoteSnapshotBuffer,
  pushRemoteSnapshot,
  sampleRemoteSnapshot,
  REMOTE_SNAPSHOT_BUFFER_LIMIT
} from "../src/remote-snapshot.js";

const point = (x, yaw = 0) => ({ x, y: 2, z: -x, yaw });

test("remote snapshots reject malformed positions, invalid clocks, and stale sequences", () => {
  const buffer = createRemoteSnapshotBuffer();
  assert.equal(pushRemoteSnapshot(buffer, point(0), { sequence: 1, receivedAt: 10 }), true);
  assert.equal(pushRemoteSnapshot(buffer, point(2), { sequence: 1, receivedAt: 20 }), false);
  assert.equal(pushRemoteSnapshot(buffer, point(2), { sequence: 0, receivedAt: 20 }), false);
  assert.equal(pushRemoteSnapshot(buffer, { x: Infinity, y: 0, z: 0, yaw: 0 }, { sequence: 2, receivedAt: 20 }), false);
  assert.equal(pushRemoteSnapshot(buffer, point(2), { sequence: 2, receivedAt: 9 }), false);
  assert.equal(pushRemoteSnapshot(buffer, point(2), { sequence: 2, receivedAt: Number.NaN }), false);
  assert.equal(buffer.items.length, 1);
  assert.equal(buffer.lastSequence, 1);
});

test("remote snapshots interpolate positions and shortest-path yaw", () => {
  const buffer = createRemoteSnapshotBuffer();
  pushRemoteSnapshot(buffer, point(0, Math.PI - 0.1), { sequence: 1, receivedAt: 100 });
  pushRemoteSnapshot(buffer, point(10, -Math.PI + 0.1), { sequence: 2, receivedAt: 200 });
  const middle = sampleRemoteSnapshot(buffer, 150);
  assert.equal(middle.x, 5);
  assert.equal(middle.y, 2);
  assert.equal(middle.z, -5);
  assert.ok(Math.abs(Math.abs(middle.yaw) - Math.PI) < 0.00001);
});

test("remote snapshot sampling clamps to available endpoints", () => {
  const buffer = createRemoteSnapshotBuffer();
  pushRemoteSnapshot(buffer, point(3), { sequence: 1, receivedAt: 100 });
  pushRemoteSnapshot(buffer, point(7), { sequence: 2, receivedAt: 200 });
  assert.deepEqual(sampleRemoteSnapshot(buffer, 20), point(3));
  assert.deepEqual(sampleRemoteSnapshot(buffer, 500), point(7));
  assert.equal(sampleRemoteSnapshot(null, 100), null);
  assert.equal(sampleRemoteSnapshot(buffer, Number.NaN), null);
});

test("remote snapshot history is bounded and sequence order remains monotonic", () => {
  const buffer = createRemoteSnapshotBuffer();
  for (let index = 0; index < REMOTE_SNAPSHOT_BUFFER_LIMIT + 4; index += 1) {
    assert.equal(pushRemoteSnapshot(buffer, point(index), { sequence: index, receivedAt: index * 80 }), true);
  }
  assert.equal(buffer.items.length, REMOTE_SNAPSHOT_BUFFER_LIMIT);
  assert.equal(buffer.items[0].sequence, 4);
  assert.equal(buffer.items.at(-1).sequence, REMOTE_SNAPSHOT_BUFFER_LIMIT + 3);
});
