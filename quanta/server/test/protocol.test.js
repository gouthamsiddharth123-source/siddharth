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


test("quick chat only accepts approved preset message keys", () => {
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: "quick-chat", key: "hello" })), { type: "quick-chat", key: "hello" });
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: "quick-chat", key: "build" })), { type: "quick-chat", key: "build" });
  assert.equal(parseClientMessage(JSON.stringify({ type: "quick-chat", key: "custom", text: "arbitrary content" })), null);
  assert.equal(parseClientMessage(JSON.stringify({ type: "quick-chat", key: "hello<script>" })), null);
});
