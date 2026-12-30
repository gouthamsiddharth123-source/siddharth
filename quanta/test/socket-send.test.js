import test from "node:test";
import assert from "node:assert/strict";
import { sendSocketMessage } from "../server/socket-send.js";

test("server send helper serializes and sends only on an open socket", () => {
  const sent = [];
  const socket = { readyState: 1, send: (payload) => sent.push(payload) };
  assert.equal(sendSocketMessage(socket, { type: "joined", room: "friends" }), true);
  assert.deepEqual(sent, ['{"type":"joined","room":"friends"}']);
});

test("server send helper ignores closed or incomplete sockets", () => {
  assert.equal(sendSocketMessage({ readyState: 3, send() {} }, { type: "left" }), false);
  assert.equal(sendSocketMessage({ readyState: 1 }, { type: "left" }), false);
  assert.equal(sendSocketMessage(null, { type: "left" }), false);
});

test("server send helper contains transport and serialization exceptions", () => {
  assert.equal(sendSocketMessage({ readyState: 1, send() { throw new Error("socket closed during send"); } }, { type: "left" }), false);
  const circular = {};
  circular.self = circular;
  assert.equal(sendSocketMessage({ readyState: 1, send() { throw new Error("must not be called"); } }, circular), false);
});

test("server send helper respects a supplied open-state constant", () => {
  const sent = [];
  assert.equal(sendSocketMessage({ readyState: 7, send: (payload) => sent.push(payload) }, { ok: true }, 7), true);
  assert.deepEqual(sent, ['{"ok":true}']);
});
