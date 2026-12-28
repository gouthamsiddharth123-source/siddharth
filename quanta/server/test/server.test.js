import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
import { createMultiplayerServer } from "../server.js";

function waitForMessage(socket, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(new Error("message timeout")); }, 2000);
    const onMessage = (raw) => {
      const message = JSON.parse(raw.toString());
      if (!predicate(message)) return;
      cleanup();
      resolve(message);
    };
    const onError = (error) => { cleanup(); reject(error); };
    function cleanup() { clearTimeout(timeout); socket.off("message", onMessage); socket.off("error", onError); }
    socket.on("message", onMessage);
    socket.on("error", onError);
  });
}

async function connect(url) {
  const socket = new WebSocket(url, { origin: "http://localhost:5173" });
  await once(socket, "open");
  return socket;
}

test("health endpoint reports service state", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const response = await fetch(`http://127.0.0.1:${address.port}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: "quanta-multiplayer", rooms: 0, players: 0 });
});

test("two guest players can join a room and exchange movement", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  const second = await connect(url);
  t.after(() => { first.close(); second.close(); });
  const firstJoin = waitForMessage(first, (m) => m.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "test-room", name: "First" }));
  const firstWelcome = await firstJoin;
  const secondJoin = waitForMessage(second, (m) => m.type === "joined");
  const firstSeesSecond = waitForMessage(first, (m) => m.type === "player-joined");
  second.send(JSON.stringify({ type: "join", room: "test-room", name: "Second" }));
  const secondWelcome = await secondJoin;
  await firstSeesSecond;
  assert.equal(secondWelcome.players.length, 1);
  const movement = waitForMessage(second, (m) => m.type === "player-moved");
  first.send(JSON.stringify({ type: "move", position: { x: 4, y: 1, z: -2, yaw: 0.5 } }));
  const update = await movement;
  assert.equal(update.id, firstWelcome.selfId);
  assert.deepEqual(update.position, { x: 4, y: 1, z: -2, yaw: 0.5 });
});

test("guest rooms enforce the 16-player capacity", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const sockets = await Promise.all(Array.from({ length: 17 }, () => connect(url)));
  t.after(() => sockets.forEach((socket) => socket.close()));
  for (let index = 0; index < 16; index += 1) {
    const joined = waitForMessage(sockets[index], (message) => message.type === "joined");
    sockets[index].send(JSON.stringify({ type: "join", room: "full-room", name: "Guest " + index }));
    await joined;
  }
  const rejected = waitForMessage(sockets[16], (message) => message.type === "error");
  sockets[16].send(JSON.stringify({ type: "join", room: "full-room", name: "Extra Guest" }));
  assert.equal((await rejected).code, "room_full");
  assert.equal(service.rooms.get("full-room").size, 16);
});

test("invalid room requests are rejected without joining", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const error = waitForMessage(socket, (m) => m.type === "error");
  socket.send(JSON.stringify({ type: "join", room: "../bad", name: "Pilot" }));
  assert.equal((await error).code, "invalid_message");
  assert.equal(service.rooms.size, 0);
});
