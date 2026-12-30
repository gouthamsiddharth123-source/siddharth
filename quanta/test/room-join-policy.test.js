import test from "node:test";
import assert from "node:assert/strict";
import { getRoomJoinRejection } from "../server/room-join-policy.js";

const limits = { roomCount: 500, maxRooms: 500, maxPlayersPerRoom: 16 };

test("full destination rejects a newcomer without changing room membership", () => {
  const current = new Map([["self", {}], ["peer", {}]]);
  const destination = new Map(Array.from({ length: 16 }, (_, i) => [String(i), {}]));
  assert.equal(getRoomJoinRejection({ clientId: "self", currentRoom: current, destinationRoom: destination, ...limits }), "room_full");
  assert.equal(current.has("self"), true);
});

test("server at room limit allows a swap when leaving the only occupied room", () => {
  const current = new Map([["self", {}]]);
  assert.equal(getRoomJoinRejection({ clientId: "self", currentRoom: current, destinationRoom: null, ...limits }), null);
});

test("server at room limit rejects creating a room when peers remain behind", () => {
  const current = new Map([["self", {}], ["peer", {}]]);
  assert.equal(getRoomJoinRejection({ clientId: "self", currentRoom: current, destinationRoom: null, ...limits }), "server_full");
});

test("same-room rejoin does not reject the client already occupying a full room", () => {
  const destination = new Map(Array.from({ length: 16 }, (_, i) => [String(i), {}]));
  destination.set("self", {});
  assert.equal(getRoomJoinRejection({ clientId: "self", currentRoom: destination, destinationRoom: destination, ...limits }), null);
});
