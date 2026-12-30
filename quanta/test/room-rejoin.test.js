import test from "node:test";
import assert from "node:assert/strict";
import { getExistingRoomForRejoin } from "../server/room-rejoin.js";

test("returns the current room for a repeated join without mutating membership", () => {
  const client = { id: "p1", room: "room-a" };
  const room = new Map([["p1", client]]);
  room.objectives = new Set(["checkpoint-1"]);
  const rooms = new Map([["room-a", room]]);
  assert.equal(getExistingRoomForRejoin(rooms, client, "room-a"), room);
  assert.equal(rooms.get("room-a"), room);
  assert.equal(room.has("p1"), true);
  assert.equal(room.objectives.has("checkpoint-1"), true);
});

test("returns null for a different room, missing membership, or invalid request", () => {
  const client = { id: "p1", room: "room-a" };
  const rooms = new Map([["room-a", new Map()]]);
  assert.equal(getExistingRoomForRejoin(rooms, client, "room-b"), null);
  assert.equal(getExistingRoomForRejoin(rooms, client, "room-a"), null);
  assert.equal(getExistingRoomForRejoin(rooms, client, ""), null);
  assert.equal(getExistingRoomForRejoin(rooms, null, "room-a"), null);
});
