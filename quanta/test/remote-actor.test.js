import test from "node:test";
import assert from "node:assert/strict";
import { normalizeRemoteActor, normalizeRemoteActors, normalizeRemoteName } from "../src/remote-actor.js";

test("remote actor snapshots require a safe ID and bounded finite position", () => {
  assert.deepEqual(normalizeRemoteActor({
    id: "guest_123",
    name: "Explorer",
    position: { x: 1, y: 2, z: 3, yaw: Math.PI }
  }), {
    id: "guest_123",
    name: "Explorer",
    position: { x: 1, y: 2, z: 3, yaw: Math.PI }
  });
  for (const actor of [
    null,
    [],
    {},
    { id: "", position: { x: 0, y: 0, z: 0, yaw: 0 } },
    { id: "bad id", position: { x: 0, y: 0, z: 0, yaw: 0 } },
    { id: "guest", position: null },
    { id: "guest", position: { x: Infinity, y: 0, z: 0, yaw: 0 } },
    { id: "x".repeat(65), position: { x: 0, y: 0, z: 0, yaw: 0 } }
  ]) assert.equal(normalizeRemoteActor(actor), null);
});

test("remote actor names are bounded, stripped and given a safe fallback", () => {
  const position = { x: 0, y: 0, z: 0, yaw: 0 };
  assert.equal(normalizeRemoteActor({ id: "a", name: "<Pilot>\u0000", position }).name, "Pilot");
  assert.equal(normalizeRemoteActor({ id: "b", name: "N".repeat(80), position }).name, "N".repeat(20));
  assert.equal(normalizeRemoteActor({ id: "c", name: "   ", position }).name, "Guest");
  assert.equal(normalizeRemoteActor({ id: "d", position }, "Pilot").name, "Pilot");
});

test("remote actor collections reject non-arrays, self entries and duplicate IDs, with a hard cap", () => {
  const position = { x: 0, y: 0, z: 0, yaw: 0 };
  assert.deepEqual(normalizeRemoteActors(null), []);
  const actors = [
    { id: "self", position },
    { id: "one", name: "One", position },
    { id: "one", name: "Duplicate", position },
    { id: "two", name: "Two", position },
    { id: "three", name: "Three", position }
  ];
  assert.deepEqual(normalizeRemoteActors(actors, "Guest", "self", 2).map((actor) => actor.id), ["one", "two"]);
  assert.equal(normalizeRemoteActors(actors, "Guest", "self", 99).length, 3);
  const crowded = Array.from({ length: 20 }, (_, index) => ({
    id: "player_" + index,
    name: "Player " + index,
    position
  }));
  assert.equal(normalizeRemoteActors(crowded, "Guest", null, 99).length, 15);
});

test("remote display names are sanitized consistently when they change in a live room", () => {
  assert.equal(normalizeRemoteName("<Pilot>\u0000"), "Pilot");
  assert.equal(normalizeRemoteName("  "), "Guest");
  assert.equal(normalizeRemoteName("R".repeat(80)), "R".repeat(20));
  assert.equal(normalizeRemoteName(null, "Racer"), "Racer");
});
