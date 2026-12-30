import test from "node:test";
import assert from "node:assert/strict";
import { removeClientFromRoom } from "../server/room-membership.js";

test("leaving removes the player and racer and notifies remaining peers", () => {
  const rooms = new Map();
  const leaver = { id: "p1", room: "room-a" };
  const peer = { id: "p2", room: "room-a" };
  const room = new Map([[leaver.id, leaver], [peer.id, peer]]);
  room.racers = new Map([[leaver.id, { id: leaver.id }], [peer.id, { id: peer.id }]]);
  rooms.set("room-a", room);
  const notices = [];
  assert.equal(removeClientFromRoom(rooms, leaver, (target, message) => notices.push([target.id, message])), true);
  assert.equal(room.has("p1"), false);
  assert.equal(room.racers.has("p1"), false);
  assert.equal(room.racers.has("p2"), true);
  assert.deepEqual(notices, [["p2", { type: "player-left", id: "p1" }]]);
  assert.equal(leaver.room, null);
  assert.equal(rooms.has("room-a"), true);
});

test("last player leaving deletes the empty room", () => {
  const rooms = new Map();
  const leaver = { id: "p1", room: "room-a" };
  const room = new Map([[leaver.id, leaver]]);
  room.racers = new Map([[leaver.id, { id: leaver.id }]]);
  rooms.set("room-a", room);
  assert.equal(removeClientFromRoom(rooms, leaver), true);
  assert.equal(rooms.has("room-a"), false);
  assert.equal(leaver.room, null);
});

test("leaving is idempotent and tolerates a missing room", () => {
  const rooms = new Map();
  const client = { id: "p1", room: "missing-room" };
  assert.equal(removeClientFromRoom(rooms, client), true);
  assert.equal(client.room, null);
  assert.equal(removeClientFromRoom(rooms, client), false);
  assert.equal(rooms.size, 0);
});
