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
