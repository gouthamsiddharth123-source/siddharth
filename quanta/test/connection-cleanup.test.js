import test from "node:test";
import assert from "node:assert/strict";
import { cleanupDisconnectedClient } from "../server/connection-cleanup.js";

test("disconnect cleanup removes client, room membership, racer state and notifies peers", () => {
  const clients = new Set();
  const leaver = { id: "p1", room: "room-a", connected: true };
  const peer = { id: "p2", room: "room-a" };
  clients.add(leaver);
  const room = new Map([[leaver.id, leaver], [peer.id, peer]]);
  room.racers = new Map([[leaver.id, { id: leaver.id }]]);
  const rooms = new Map([["room-a", room]]);
  const notices = [];
  assert.equal(cleanupDisconnectedClient(clients, rooms, leaver, (target, message) => notices.push([target.id, message])), true);
  assert.equal(leaver.connected, false);
  assert.equal(clients.has(leaver), false);
  assert.equal(room.has(leaver.id), false);
  assert.equal(room.racers.has(leaver.id), false);
  assert.deepEqual(notices, [["p2", { type: "player-left", id: "p1" }]]);
});

test("duplicate close and error events are harmless", () => {
  const clients = new Set();
  const client = { id: "p1", room: null, connected: true };
  clients.add(client);
  assert.equal(cleanupDisconnectedClient(clients, new Map(), client), true);
  assert.equal(cleanupDisconnectedClient(clients, new Map(), client), false);
  assert.equal(clients.size, 0);
});
