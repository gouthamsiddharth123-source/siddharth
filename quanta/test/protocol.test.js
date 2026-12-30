import test from "node:test";
import assert from "node:assert/strict";
import { parseClientMessage } from "../server/protocol.js";

test("protocol parser accepts bounded JSON strings and websocket buffers", () => {
  const message = { type: "join", room: "friends", name: "Explorer" };
  const json = JSON.stringify(message);
  assert.deepEqual(parseClientMessage(json), message);
  assert.deepEqual(parseClientMessage(Buffer.from(json, "utf8")), message);
});

test("protocol parser rejects oversized UTF-8 strings and buffers before JSON parsing", () => {
  assert.equal(parseClientMessage(" ".repeat(2049)), null);
  assert.equal(parseClientMessage(Buffer.alloc(2049, 0x20)), null);
  assert.equal(parseClientMessage(JSON.stringify({ type: "join", room: "friends", name: "é".repeat(1100) })), null);
});

test("protocol parser rejects unsupported payload types and malformed JSON", () => {
  for (const value of [null, undefined, 42, {}, [], new Uint8Array([123]), "{", "null", "[]"]) {
    assert.equal(parseClientMessage(value), null);
  }
});

test("protocol parser keeps quick-chat keys restricted to own preset entries", () => {
  assert.deepEqual(parseClientMessage('{"type":"quick-chat","key":"hello"}'), { type: "quick-chat", key: "hello" });
  for (const key of ["toString", "__proto__", "constructor", "unknown"]) {
    assert.equal(parseClientMessage(JSON.stringify({ type: "quick-chat", key })), null);
  }
});

test("protocol parser rejects invalid movement and oversized nested messages", () => {
  assert.equal(parseClientMessage(JSON.stringify({ type: "move", position: { x: Infinity, y: 0, z: 0, yaw: 0 } })), null);
  assert.equal(parseClientMessage(JSON.stringify({ type: "move", position: { x: 201, y: 0, z: 0, yaw: 0 } })), null);
  assert.equal(parseClientMessage(JSON.stringify({ type: "join", room: "friends", name: "x".repeat(2100) })), null);
});


test("race protocol omits client lap totals and accepts legacy spoofed counters", () => {
  const base = { type: "race", position: { x: 0, y: 0, z: 0, yaw: 0 }, progress: 0.25, lane: 0, speed: 12 };
  assert.deepEqual(parseClientMessage(JSON.stringify(base)), base);
  assert.deepEqual(parseClientMessage(JSON.stringify({ ...base, laps: 999 })), base);
  assert.deepEqual(parseClientMessage(JSON.stringify({ ...base, laps: -50 })), base);
});

test("race protocol still rejects invalid movement and speed fields", () => {
  const base = { type: "race", position: { x: 0, y: 0, z: 0, yaw: 0 }, progress: 0.25, lane: 0, speed: 12 };
  assert.equal(parseClientMessage(JSON.stringify({ ...base, speed: 41 })), null);
  assert.equal(parseClientMessage(JSON.stringify({ ...base, progress: 1 })), null);
  assert.equal(parseClientMessage(JSON.stringify({ ...base, lane: 3.31 })), null);
  assert.equal(parseClientMessage(JSON.stringify({ ...base, position: { x: 201, y: 0, z: 0, yaw: 0 } })), null);
});
