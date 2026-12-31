import test from "node:test";
import assert from "node:assert/strict";
import { normalizeDisplayName, normalizeMovement, normalizeRoomId, parseClientMessage } from "../protocol.js";

test("room IDs are normalized and constrained", () => {
  assert.equal(normalizeRoomId("  Sky-Room-7 "), "sky-room-7");
  assert.equal(normalizeRoomId("ab"), null);
  assert.equal(normalizeRoomId("../admin"), null);
  assert.equal(normalizeRoomId(42), null);
});

test("display names remove controls and markup delimiters", () => {
  assert.equal(normalizeDisplayName("  <Nova>\nPilot  "), "NovaPilot");
  assert.equal(normalizeDisplayName(""), "Explorer");
  assert.equal(normalizeDisplayName("abcdefghijklmnopqrstuvwxyz").length, 20);
});

test("movement accepts finite bounded coordinates only", () => {
  assert.deepEqual(normalizeMovement({ x: 2, y: 3, z: -4, yaw: 1 }), { x: 2, y: 3, z: -4, yaw: 1 });
  assert.equal(normalizeMovement({ x: Infinity, y: 0, z: 0, yaw: 0 }), null);
  assert.equal(normalizeMovement({ x: 201, y: 0, z: 0, yaw: 0 }), null);
  assert.equal(normalizeMovement({ x: 0, y: 0, z: 0, yaw: 20 }), null);
});

test("client messages are schema checked", () => {
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: "join", room: "Open-World", name: "Pilot" })), { type: "join", room: "open-world", name: "Pilot" });
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: "join", room: "Open-World", name: "Pilot", token: "A".repeat(40) })), { type: "join", room: "open-world", name: "Pilot", token: "A".repeat(40) });
  assert.equal(parseClientMessage(JSON.stringify({ type: "join", room: "Open-World", token: "bad token" })), null);
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: "leave" })), { type: "leave" });
  assert.equal(parseClientMessage("{"), null);
  assert.equal(parseClientMessage(JSON.stringify({ type: "admin", command: "grant" })), null);
  assert.equal(parseClientMessage(JSON.stringify({ type: "move", position: { x: "0", y: 0, z: 0, yaw: 0 } })), null);
});


test("objective messages accept only real collectible IDs and in-range indexes", () => {
  for (const key of [
    "world0:crystal:0",
    "world0:crystal:7",
    "world1:shard:9",
    "world3:crate:7",
    "world4:rune:4",
    "world5:pearl:7",
    "world6:core:5"
  ]) {
    assert.deepEqual(
      parseClientMessage(JSON.stringify({ type: "objective", action: "collect", key })),
      { type: "objective", action: "collect", key }
    );
  }

  for (const key of [
    "world0:crystal:8",
    "world1:shard:10",
    "world2:crystal:0",
    "world3:crate:8",
    "world4:rune:5",
    "world5:pearl:8",
    "world6:core:6",
    "world0:shard:0",
    "world6:core:-1",
    "world6:core:999999999999999999999999"
  ]) {
    assert.equal(parseClientMessage(JSON.stringify({ type: "objective", action: "collect", key })), null, key);
  }
});

test("quick chat only accepts approved preset message keys", () => {
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: "quick-chat", key: "hello" })), { type: "quick-chat", key: "hello" });
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: "quick-chat", key: "build" })), { type: "quick-chat", key: "build" });
  assert.equal(parseClientMessage(JSON.stringify({ type: "quick-chat", key: "custom", text: "arbitrary content" })), null);
  assert.equal(parseClientMessage(JSON.stringify({ type: "quick-chat", key: "hello<script>" })), null);
});

test("race messages normalize server-owned lap data and reject malformed state", () => {
  const race = {
    type: "race",
    position: { x: 1, y: 7.5, z: 2, yaw: 0.25 },
    progress: 0.4,
    lane: -1.2,
    speed: 18,
    laps: 999,
    sequence: 9000,
    extra: "ignored"
  };
  assert.deepEqual(parseClientMessage(JSON.stringify(race)), {
    type: "race",
    position: { x: 1, y: 7.5, z: 2, yaw: 0.25 },
    progress: 0.4,
    lane: -1.2,
    speed: 18
  });
  for (const patch of [
    { progress: 1 },
    { progress: -0.01 },
    { lane: 3.31 },
    { speed: 40.01 },
    { position: { x: 0, y: 0, z: 0, yaw: Infinity } }
  ]) {
    const invalid = { ...race, ...patch };
    assert.equal(parseClientMessage(JSON.stringify(invalid)), null);
  }
});

test("client message parser rejects arrays, unsupported input types and oversized payloads", () => {
  assert.equal(parseClientMessage("[]"), null);
  assert.equal(parseClientMessage("{}"), null);
  assert.equal(parseClientMessage(Buffer.from("[]")), null);
  assert.equal(parseClientMessage({ type: "leave" }), null);
  assert.equal(parseClientMessage(" ".repeat(2049)), null);
  assert.equal(parseClientMessage(Buffer.alloc(2049, 32)), null);
});
