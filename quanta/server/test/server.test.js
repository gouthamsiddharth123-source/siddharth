import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { createMultiplayerServer } from "../server.js";
import { createAuthStore } from "../auth-store.js";
import { getRaceTrackPosition } from "../race-track.js";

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


test("WebSocket clients are disconnected after exceeding the per-second message limit", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  const closed = once(socket, "close");
  for (let index = 0; index < 41; index += 1) {
    socket.send(JSON.stringify({ type: "leave" }));
  }
  const [code, reason] = await closed;
  assert.equal(code, 1008);
  assert.equal(reason.toString(), "rate limit");
  const cleanupDeadline = Date.now() + 1000;
  while (service.clients.size !== 0 && Date.now() < cleanupDeadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(service.clients.size, 0);
});

test("WebSocket message rate limit resets when the injected clock moves backward", async (t) => {
  let currentTime = 5000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());

  for (let index = 0; index < 40; index += 1) {
    socket.send(JSON.stringify({ type: "leave" }));
  }

  currentTime = 4000;
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "clock-rollback", name: "Clock Guest" }));
  const welcome = await joined;
  assert.ok(welcome.selfId);
  assert.equal(socket.readyState, WebSocket.OPEN);
  assert.equal(service.clients.size, 1);
});

test("multiplayer heartbeat interval rejects invalid values", () => {
  assert.throws(() => createMultiplayerServer({ heartbeatIntervalMs: 0 }), {
    name: "RangeError",
    message: "heartbeatIntervalMs must be an integer of at least 10"
  });
  assert.throws(() => createMultiplayerServer({ heartbeatIntervalMs: 9 }), RangeError);
  assert.throws(() => createMultiplayerServer({ heartbeatIntervalMs: 10.5 }), RangeError);
  assert.throws(() => createMultiplayerServer({ sessionTtlMs: 0 }), { name: "RangeError", message: "sessionTtlMs must be a positive safe integer" });
  assert.throws(() => createMultiplayerServer({ sessionTtlMs: 1.5 }), RangeError);
  assert.throws(() => createMultiplayerServer({ maxSessions: 0 }), { name: "RangeError", message: "maxSessions must be a positive safe integer" });
  assert.throws(() => createMultiplayerServer({ maxSessions: 1.5 }), RangeError);
});

test("multiplayer heartbeat keeps responsive clients connected", async (t) => {
  const service = createMultiplayerServer({ heartbeatIntervalMs: 20 });
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());

  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "heartbeat-responsive", name: "Responsive Client" }));
  await joined;

  const serverClient = [...service.clients][0];
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      serverClient.socket.off("pong", onPong);
      reject(new Error("responsive client did not answer the heartbeat"));
    }, 1000);
    function onPong() {
      clearTimeout(timeout);
      resolve();
    }
    serverClient.socket.once("pong", onPong);
  });

  assert.equal(serverClient.alive, true);
  assert.equal(service.clients.size, 1);
  assert.equal(service.rooms.get("heartbeat-responsive").size, 1);
});

test("multiplayer heartbeat terminates stale clients and removes their room", async (t) => {
  const service = createMultiplayerServer({ heartbeatIntervalMs: 20 });
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());

  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "heartbeat-stale", name: "Unresponsive Client" }));
  await joined;

  const serverClient = [...service.clients][0];
  serverClient.socket.ping = () => {};
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("close", onClose);
      reject(new Error("stale client was not terminated by the heartbeat"));
    }, 1000);
    function onClose() {
      clearTimeout(timeout);
      resolve();
    }
    socket.once("close", onClose);
  });

  const cleanupDeadline = Date.now() + 1000;
  while (service.clients.size !== 0 && Date.now() < cleanupDeadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(service.clients.size, 0);
  assert.equal(service.rooms.has("heartbeat-stale"), false);
});

test("concurrent listen calls share one server startup", async (t) => {
  const service = createMultiplayerServer();
  t.after(() => service.close());

  const [first, second, third] = await Promise.all([
    service.listen(),
    service.listen(),
    service.listen()
  ]);

  assert.equal(first.port, second.port);
  assert.equal(second.port, third.port);
  assert.equal(service.httpServer.listening, true);
  assert.deepEqual(await service.listen(), first);
});

test("server can be closed before its first listen call", async () => {
  const service = createMultiplayerServer();
  await service.close();
  assert.equal(service.httpServer.listening, false);
  await assert.rejects(service.listen(), /closing or closed/);
});

test("server can be closed after a failed bind attempt", async (t) => {
  const first = createMultiplayerServer();
  const address = await first.listen();
  t.after(() => first.close());

  const second = createMultiplayerServer({ port: address.port });
  await assert.rejects(second.listen());
  await second.close();
  assert.equal(second.httpServer.listening, false);
});

test("server shutdown is safe to await more than once", async () => {
  const service = createMultiplayerServer();
  await service.listen();
  const firstClose = service.close();
  const secondClose = service.close();
  assert.equal(firstClose, secondClose);
  await Promise.all([firstClose, secondClose]);
  await service.close();
  assert.equal(service.httpServer.listening, false);
  assert.equal(service.clients.size, 0);
  await assert.rejects(service.listen(), /closing or closed/);
});

test("health endpoint reports service state", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const response = await fetch(`http://127.0.0.1:${address.port}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: "quanta-multiplayer", rooms: 0, players: 0 });
});

test("readiness endpoint reports whether the server accepts work", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());

  const response = await fetch(`http://127.0.0.1:${address.port}/ready`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ready: true, service: "quanta-multiplayer" });
});

test("API rate limiting caps repeated requests from one client address", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `http://127.0.0.1:${address.port}/api/profile`;
  let lastResponse;
  for (let attempt = 0; attempt < 21; attempt += 1) {
    lastResponse = await fetch(url, { headers: { connection: "close" } });
    if (attempt < 20) assert.equal(lastResponse.status, 401);
  }
  assert.equal(lastResponse.status, 429);
  assert.ok(Number(lastResponse.headers.get("retry-after")) >= 1);
  assert.ok(Number(lastResponse.headers.get("retry-after")) <= 60);
  assert.deepEqual(await lastResponse.json(), { error: "rate_limited" });
});

test("API rate-limit window resets at exactly 60 seconds", async (t) => {
  let currentTime = 1000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const url = `http://127.0.0.1:${address.port}/api/profile`;
  const request = () => fetch(url, { headers: { connection: "close" } });

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await request();
    assert.equal(response.status, 401);
    await response.body?.cancel();
  }

  currentTime = 60999;
  const stillLimited = await request();
  assert.equal(stillLimited.status, 429);
  await stillLimited.body?.cancel();

  currentTime = 61000;
  const reset = await request();
  assert.equal(reset.status, 401);
});

test("server rejects WebSocket upgrades from untrusted browser origins", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/multiplayer`, { origin: "https://untrusted.example" });
  const [request, response] = await once(socket, "unexpected-response");
  assert.ok(request);
  assert.equal(response.statusCode, 403);
  response.resume();
  assert.equal(service.clients.size, 0);
});

test("server rejects WebSocket connections above its global client limit", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  t.after(() => first.close());
  const second = new WebSocket(url, { origin: "http://localhost:5173" });
  const closed = once(second, "close");
  await once(second, "open");
  const [code] = await closed;
  assert.equal(code, 1013);
  assert.equal(service.clients.size, 1);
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
  const joinedNotice = await firstSeesSecond;
  assert.equal(joinedNotice.player.sequence, 0);
  assert.equal(secondWelcome.players.length, 1);
  assert.equal(secondWelcome.players[0].sequence, 0);
  const movement = waitForMessage(second, (m) => m.type === "player-moved");
  first.send(JSON.stringify({ type: "move", position: { x: 2, y: 0, z: -1, yaw: 0.5 } }));
  const update = await movement;
  assert.equal(update.id, firstWelcome.selfId);
  assert.deepEqual(update.position, { x: 2, y: 0, z: -1, yaw: 0.5 });
  assert.equal(update.sequence, 1);
  assert.ok(Number.isFinite(update.serverTime));
});

test("server rejects race clients that join with completed laps", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "race-start-w2", name: "NewRacer" }));
  await joined;
  const rejected = waitForMessage(socket, (message) => message.type === "error");
  socket.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 3 }));
  assert.equal((await rejected).code, "race_state_rejected");
  assert.equal(service.rooms.get("race-start-w2").racers.has([...service.clients][0].id), false);
});

test("server rejects implausible race speed and lane changes", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const player = await connect(url);
  const observer = await connect(url);
  t.after(() => { player.close(); observer.close(); });
  const playerJoined = waitForMessage(player, (message) => message.type === "joined");
  player.send(JSON.stringify({ type: "join", room: "race-validation-w2", name: "Racer" }));
  await playerJoined;
  const observerJoined = waitForMessage(observer, (message) => message.type === "joined");
  observer.send(JSON.stringify({ type: "join", room: "race-validation-w2", name: "Observer" }));
  await observerJoined;

  const initialState = waitForMessage(observer, (message) => message.type === "race-state");
  player.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));
  await initialState;

  const racer = [...service.clients].find((client) => client.name === "Racer");
  const savedState = service.rooms.get("race-validation-w2").racers.get(racer.id);
  savedState.updatedAt = Date.now();
  const rejectedLane = waitForMessage(player, (message) => message.type === "error");
  player.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0.001, 3.3), progress: 0.001, lane: 3.3, speed: 0, laps: 0 }));
  assert.equal((await rejectedLane).code, "race_state_rejected");
  assert.equal(savedState.lane, 0);

  savedState.updatedAt = Date.now();
  const rejectedSpeed = waitForMessage(player, (message) => message.type === "error");
  player.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0.001, 0), progress: 0.001, lane: 0, speed: 40, laps: 0 }));
  assert.equal((await rejectedSpeed).code, "race_state_rejected");
  assert.equal(savedState.speed, 0);
});

test("race validation uses the injected server clock", async (t) => {
  let currentTime = 5000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const player = await connect(url);
  const observer = await connect(url);
  t.after(() => { player.close(); observer.close(); });

  const playerJoined = waitForMessage(player, (message) => message.type === "joined");
  player.send(JSON.stringify({ type: "join", room: "race-clock-w2", name: "Clock Racer" }));
  const welcome = await playerJoined;
  const observerJoined = waitForMessage(observer, (message) => message.type === "joined");
  observer.send(JSON.stringify({ type: "join", room: "race-clock-w2", name: "Observer" }));
  await observerJoined;

  const firstBroadcast = waitForMessage(observer, (message) => message.type === "race-state");
  player.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));
  await firstBroadcast;
  const racers = service.rooms.get("race-clock-w2").racers;
  assert.equal(racers.get(welcome.selfId).updatedAt, 5000);

  currentTime = 6000;
  const secondBroadcast = waitForMessage(observer, (message) => message.type === "race-state");
  player.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));
  await secondBroadcast;
  assert.equal(racers.get(welcome.selfId).updatedAt, 6000);
});

test("server rejects implausible player movement jumps", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const player = await connect(url);
  t.after(() => player.close());
  const joined = waitForMessage(player, (message) => message.type === "joined");
  player.send(JSON.stringify({ type: "join", room: "movement-check", name: "Pilot" }));
  const welcome = await joined;
  player.send(JSON.stringify({ type: "move", position: { x: 1, y: 0, z: 0, yaw: 0 } }));
  // The server does not echo movement to its sender; verify its authoritative
  // snapshot before attempting an implausible jump.
  const client = [...service.clients].find((entry) => entry.id === welcome.selfId);
  assert.deepEqual(client.position, { x: 1, y: 0, z: 0, yaw: 0 });
  const rejected = waitForMessage(player, (message) => message.type === "error");
  player.send(JSON.stringify({ type: "move", position: { x: 100, y: 0, z: 0, yaw: 0 } }));
  assert.equal((await rejected).code, "movement_rejected");
  assert.deepEqual(client.position, { x: 1, y: 0, z: 0, yaw: 0 });
});

test("the first movement update cannot teleport away from room spawn", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect("ws://127.0.0.1:" + address.port + "/multiplayer");
  t.after(() => socket.close());

  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "spawn-guard-room", name: "SpawnGuard" }));
  const welcome = await joined;
  const client = [...service.clients].find((entry) => entry.id === welcome.selfId);
  assert.deepEqual(client.position, { x: 0, y: 0, z: 0, yaw: 0 });

  const rejected = waitForMessage(socket, (message) => message.type === "error");
  socket.send(JSON.stringify({ type: "move", position: { x: 100, y: 0, z: 0, yaw: 0 } }));
  assert.equal((await rejected).code, "movement_rejected");
  assert.deepEqual(client.position, { x: 0, y: 0, z: 0, yaw: 0 });
});

test("simultaneous room joins enforce the player limit and reclaim a disconnected slot", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const sockets = await Promise.all(Array.from({ length: 24 }, () => connect(url)));
  t.after(() => sockets.forEach((socket) => socket.close()));

  const responses = sockets.map((socket) => waitForMessage(
    socket,
    (message) => message.type === "joined" || message.type === "error"
  ));
  for (let index = 0; index < sockets.length; index += 1) {
    sockets[index].send(JSON.stringify({
      type: "join",
      room: "simultaneous-capacity",
      name: "Load Guest " + index
    }));
  }

  const results = await Promise.all(responses);
  const joined = results.filter((message) => message.type === "joined");
  const rejected = results.filter((message) => message.type === "error");
  assert.equal(joined.length, 16);
  assert.equal(rejected.length, 8);
  assert.ok(rejected.every((message) => message.code === "room_full"));

  const room = service.rooms.get("simultaneous-capacity");
  assert.equal(room.size, 16);
  assert.equal(new Set(joined.map((message) => message.selfId)).size, 16);

  const departingIndex = results.findIndex((message) => message.type === "joined");
  sockets[departingIndex].terminate();
  const cleanupDeadline = Date.now() + 1000;
  while (room.size !== 15 && Date.now() < cleanupDeadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(room.size, 15);

  const availableSlot = results.findIndex((message) => message.type === "error");
  const replacementJoined = waitForMessage(sockets[availableSlot], (message) => message.type === "joined");
  sockets[availableSlot].send(JSON.stringify({
    type: "join",
    room: "simultaneous-capacity",
    name: "Replacement Guest"
  }));
  const replacement = await replacementJoined;
  assert.ok(replacement.selfId);
  assert.equal(room.size, 16);
  assert.equal(room.has(replacement.selfId), true);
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


test("collected objectives are shared once and restored to later room members", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  const second = await connect(url);
  const third = await connect(url);
  t.after(() => { first.close(); second.close(); third.close(); });
  const joinFirst = waitForMessage(first, (m) => m.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "objective-room-w0", name: "First" }));
  await joinFirst;
  const joinSecond = waitForMessage(second, (m) => m.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "objective-room-w0", name: "Second" }));
  await joinSecond;
  const firstUpdate = waitForMessage(first, (m) => m.type === "objective-collected");
  const secondUpdate = waitForMessage(second, (m) => m.type === "objective-collected");
  first.send(JSON.stringify({ type: "objective", action: "collect", key: "world0:crystal:1" }));
  assert.equal((await firstUpdate).key, "world0:crystal:1");
  assert.equal((await secondUpdate).collectorId, (await service.rooms.get("objective-room-w0").values().next().value.id));
  const duplicate = waitForMessage(first, (m) => m.type === "objective-already-collected");
  first.send(JSON.stringify({ type: "objective", action: "collect", key: "world0:crystal:1" }));
  assert.equal((await duplicate).key, "world0:crystal:1");
  const joinThird = waitForMessage(third, (m) => m.type === "joined");
  third.send(JSON.stringify({ type: "join", room: "objective-room-w0", name: "Third" }));
  assert.deepEqual((await joinThird).objectives, ["world0:crystal:1"]);
});

test("objective collection is restricted to the room's selected world", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());

  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "world-check-w1", name: "Pilot" }));
  await joined;

  const rejected = waitForMessage(socket, (message) => message.type === "error");
  socket.send(JSON.stringify({ type: "objective", action: "collect", key: "world0:crystal:0" }));
  assert.equal((await rejected).code, "objective_world_mismatch");
  assert.equal(service.rooms.get("world-check-w1").objectives.size, 0);

  const accepted = waitForMessage(socket, (message) => message.type === "objective-collected");
  socket.send(JSON.stringify({ type: "objective", action: "collect", key: "world1:shard:0" }));
  assert.equal((await accepted).key, "world1:shard:0");
});

test("objective keys are validated and cannot mutate another room", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  const second = await connect(url);
  t.after(() => { first.close(); second.close(); });
  const a = waitForMessage(first, (m) => m.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "room-alpha", name: "A" }));
  await a;
  const b = waitForMessage(second, (m) => m.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "room-bravo", name: "B" }));
  await b;
  const invalid = waitForMessage(first, (m) => m.type === "error");
  first.send(JSON.stringify({ type: "objective", action: "collect", key: "../unsafe" }));
  assert.equal((await invalid).code, "invalid_message");
  assert.deepEqual([...service.rooms.get("room-alpha").objectives], []);
  assert.deepEqual([...service.rooms.get("room-bravo").objectives], []);
});


test("room objective snapshots have a bounded size", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (m) => m.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "bounded-objectives", name: "Builder" }));
  await joined;
  for (let index = 0; index < 128; index += 1) {
    const collected = waitForMessage(socket, (m) => m.type === "objective-collected" && m.key === "item:" + index);
    socket.send(JSON.stringify({ type: "objective", action: "collect", key: "item:" + index }));
    await collected;
    await new Promise((resolve) => setTimeout(resolve, 26));
  }
  const rejected = waitForMessage(socket, (m) => m.type === "error");
  socket.send(JSON.stringify({ type: "objective", action: "collect", key: "item:overflow" }));
  assert.equal((await rejected).code, "objective_limit");
  assert.equal(service.rooms.get("bounded-objectives").objectives.size, 128);
});


test("Build Lab blocks synchronize, can be removed, and appear in later join snapshots", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  const second = await connect(url);
  const third = await connect(url);
  t.after(() => { first.close(); second.close(); third.close(); });
  const firstJoin = waitForMessage(first, (m) => m.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "build-room-w7", name: "Builder" }));
  await firstJoin;
  const secondJoin = waitForMessage(second, (m) => m.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "build-room-w7", name: "Partner" }));
  await secondJoin;
  const block = { id: "block_00000001", x: 2, y: 0.45, z: -4, shape: 2, colour: 3 };
  const firstPlaced = waitForMessage(first, (m) => m.type === "build-block-placed");
  const secondPlaced = waitForMessage(second, (m) => m.type === "build-block-placed");
  first.send(JSON.stringify({ type: "build", action: "place", block }));
  assert.deepEqual((await firstPlaced).block, block);
  assert.deepEqual((await secondPlaced).block, block);
  const thirdJoin = waitForMessage(third, (m) => m.type === "joined");
  third.send(JSON.stringify({ type: "join", room: "build-room-w7", name: "Late Builder" }));
  assert.deepEqual((await thirdJoin).buildBlocks, [block]);
  const removed = waitForMessage(second, (m) => m.type === "build-block-removed");
  first.send(JSON.stringify({ type: "build", action: "remove", id: block.id }));
  assert.equal((await removed).id, block.id);
  assert.equal(service.rooms.get("build-room-w7").buildBlocks.size, 0);
});

test("Build Lab rejects invalid block geometry and enforces the room block limit", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (m) => m.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "build-limit-w7", name: "Builder" }));
  await joined;
  const invalid = waitForMessage(socket, (m) => m.type === "error");
  socket.send(JSON.stringify({ type: "build", action: "place", block: { id: "block_bad0001", x: 500, y: 0.45, z: 0, shape: 0, colour: 0 } }));
  assert.equal((await invalid).code, "invalid_message");
  for (let index = 0; index < 48; index += 1) {
    const placed = waitForMessage(socket, (m) => m.type === "build-block-placed" && m.block.id === "block_" + String(index).padStart(8, "0"));
    socket.send(JSON.stringify({ type: "build", action: "place", block: { id: "block_" + String(index).padStart(8, "0"), x: (index % 18) * 2 - 17, y: 0.45 + Math.floor(index / 18) * 1.9, z: 0, shape: index % 3, colour: index % 5 } }));
    await placed;
    await new Promise((resolve) => setTimeout(resolve, 35));
  }
  const overflow = waitForMessage(socket, (m) => m.type === "error");
  socket.send(JSON.stringify({ type: "build", action: "place", block: { id: "block_overflow1", x: 0, y: 0.45, z: 2, shape: 0, colour: 0 } }));
  assert.equal((await overflow).code, "build_limit");
  assert.equal(service.rooms.get("build-limit-w7").buildBlocks.size, 48);
});


test("Sky Racers state is relayed and included for late joiners", async (t) => {
  let currentTime = 1000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url), second = await connect(url), late = await connect(url);
  t.after(() => { first.close(); second.close(); late.close(); });
  const joinA = waitForMessage(first, (m) => m.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "race-room-w2", name: "Pilot A" }));
  await joinA;
  const joinB = waitForMessage(second, (m) => m.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "race-room-w2", name: "Pilot B" }));
  await joinB;
  const start = waitForMessage(second, (m) => m.type === "race-state");
  first.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));
  await start;
  currentTime = 6000;
  const update = waitForMessage(second, (m) => m.type === "race-state");
  const state = { type: "race", position: getRaceTrackPosition(.15, 1.1), progress: .15, lane: 1.1, speed: 22, laps: 0 };
  first.send(JSON.stringify(state));
  assert.equal((await update).racer.progress, .15);
  const lateJoin = waitForMessage(late, (m) => m.type === "joined");
  late.send(JSON.stringify({ type: "join", room: "race-room-w2", name: "Late Pilot" }));
  assert.equal((await lateJoin).racePlayers.length, 1);
  assert.equal(service.rooms.get("race-room-w2").racers.size, 1);
});

test("Sky Racers rejects out-of-range race state", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (m) => m.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "race-invalid-w2", name: "Pilot" }));
  await joined;
  const error = waitForMessage(socket, (m) => m.type === "error");
  socket.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 1.4, lane: 0, speed: 10, laps: 0 }));
  assert.equal((await error).code, "invalid_message");
  assert.equal(service.rooms.get("race-invalid-w2").racers.size, 0);
});


test("HTTP account API registers, saves, logs in and restores a cloud profile", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-api-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const authFilePath = join(directory, "accounts.json");
  const service = createMultiplayerServer({ authFilePath });
  const address = await service.listen();
  t.after(() => service.httpServer.listening ? service.close() : undefined);
  const base = `http://127.0.0.1:${address.port}`;
  const request = (path, options = {}) => fetch(base + path, options);
  const json = (method, body, token) => ({
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body)
  });

  const registration = await request("/api/register", json("POST", { username: "CloudPilot", password: "a-long-cloud-password-123" }));
  assert.equal(registration.status, 201);
  const created = await registration.json();
  assert.equal(created.username, "CloudPilot");
  assert.equal(typeof created.token, "string");

  const profile = { type: "quanta-player-profile", version: 3, xp: 375, coins: 42, worldsCleared: [0, 3], displayName: "Cloud Pilot", buildBlueprint: [{ id: "blueprint_01", x: 2, y: 0.45, z: -4, shape: 2, colour: 3 }], checkpoints: { 3: { world: 3, position: { x: 4, y: 1, z: -2 }, yaw: 0.5, pitch: 0.1, savedAt: 1700000000000 } }, bestWorldTimes: { 0: 42.7, 3: 68.2 } };
  const save = await request("/api/profile", json("PUT", { profile }, created.token));
  assert.equal(save.status, 200);
  assert.deepEqual((await save.json()).profile, profile);

  const logout = await request("/api/logout", json("POST", {}, created.token));
  assert.equal(logout.status, 200);
  const denied = await request("/api/profile", { headers: { authorization: "Bearer " + created.token } });
  assert.equal(denied.status, 401);

  await service.close();
  const restarted = createMultiplayerServer({ authFilePath });
  const nextAddress = await restarted.listen();
  t.after(() => restarted.close());
  const login = await fetch(`http://127.0.0.1:${nextAddress.port}/api/login`, json("POST", { username: "cloudpilot", password: "a-long-cloud-password-123" }));
  assert.equal(login.status, 200);
  const signedIn = await login.json();
  const restored = await fetch(`http://127.0.0.1:${nextAddress.port}/api/profile`, { headers: { authorization: "Bearer " + signedIn.token } });
  assert.equal(restored.status, 200);
  assert.deepEqual((await restored.json()).profile, profile);
});

test("HTTP account API rejects unauthenticated profile writes and oversized bodies", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-api-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(() => service.close());
  const base = `http://127.0.0.1:${address.port}`;
  const unauthorized = await fetch(base + "/api/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ profile: { xp: 1 } }) });
  assert.equal(unauthorized.status, 401);
  const oversized = await fetch(base + "/api/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "Pilot", password: "x".repeat(41000) }) });
  assert.equal(oversized.status, 413);
});


test("account API sends CORS headers only to configured origins", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-cors-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(() => service.close());
  const base = `http://127.0.0.1:${address.port}`;
  const allowedOrigin = "http://localhost:5173";
  const allowedPreflight = await fetch(base + "/api/profile", {
    method: "OPTIONS",
    headers: {
      origin: allowedOrigin,
      "access-control-request-method": "PUT",
      "access-control-request-headers": "authorization,content-type"
    }
  });
  assert.equal(allowedPreflight.status, 204);
  assert.equal(allowedPreflight.headers.get("access-control-allow-origin"), allowedOrigin);
  assert.match(allowedPreflight.headers.get("access-control-allow-methods") || "", /PUT/);
  assert.match(allowedPreflight.headers.get("access-control-allow-headers") || "", /Authorization/);

  const registration = await fetch(base + "/api/register", {
    method: "POST",
    headers: { origin: allowedOrigin, "content-type": "application/json" },
    body: JSON.stringify({ username: "CorsPilot", password: "a-long-cors-password-123" })
  });
  assert.equal(registration.status, 201);
  assert.equal(registration.headers.get("access-control-allow-origin"), allowedOrigin);

  const rejectedPreflight = await fetch(base + "/api/profile", {
    method: "OPTIONS",
    headers: { origin: "https://untrusted.example", "access-control-request-method": "GET" }
  });
  assert.equal(rejectedPreflight.status, 403);
  assert.equal(rejectedPreflight.headers.get("access-control-allow-origin"), null);

  const rejectedRequest = await fetch(base + "/api/login", {
    method: "POST",
    headers: { origin: "https://untrusted.example", "content-type": "application/json" },
    body: JSON.stringify({ username: "CorsPilot", password: "a-long-cors-password-123" })
  });
  assert.equal(rejectedRequest.status, 403);
  assert.deepEqual(await rejectedRequest.json(), { error: "origin_not_allowed" });
});


test("authenticated QUANTA accounts use their verified username in multiplayer rooms", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-multiplayer-account-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(() => service.close());
  const base = `http://127.0.0.1:${address.port}`;
  const response = await fetch(base + "/api/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "CloudPilot", password: "correct-horse-battery-staple" })
  });
  assert.equal(response.status, 201);
  const { token } = await response.json();
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const guest = await connect(url);
  const account = await connect(url);
  t.after(() => { guest.close(); account.close(); });
  const guestJoin = waitForMessage(guest, (message) => message.type === "joined");
  guest.send(JSON.stringify({ type: "join", room: "account-room", name: "Guest" }));
  await guestJoin;
  const accountJoin = waitForMessage(account, (message) => message.type === "joined");
  const guestSeesAccount = waitForMessage(guest, (message) => message.type === "player-joined");
  account.send(JSON.stringify({ type: "join", room: "account-room", name: "SpoofedName", token }));
  await accountJoin;
  const notice = await guestSeesAccount;
  assert.equal(notice.player.name, "CloudPilot");
});


test("friends API persists requests, acceptance, and mutual removal", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friends-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const authFilePath = join(directory, "accounts.json");
  const service = createMultiplayerServer({ authFilePath });
  const address = await service.listen();
  t.after(() => service.close());
  const base = `http://127.0.0.1:${address.port}`;
  const post = (path, body, token) => fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body)
  });
  const aliceResponse = await post("/api/register", { username: "AlicePilot", password: "a-long-alice-password-123" });
  const bobResponse = await post("/api/register", { username: "BobPilot", password: "a-long-bob-password-123" });
  assert.equal(aliceResponse.status, 201);
  assert.equal(bobResponse.status, 201);
  const alice = await aliceResponse.json(), bob = await bobResponse.json();

  const sent = await post("/api/friends/request", { username: "BobPilot" }, alice.token);
  assert.equal(sent.status, 201);
  const request = (await sent.json()).request;
  assert.equal(request.to.username, "BobPilot");

  const pending = await fetch(base + "/api/friends", { headers: { authorization: "Bearer " + bob.token } });
  assert.equal(pending.status, 200);
  const bobLists = await pending.json();
  assert.equal(bobLists.incoming.length, 1);
  assert.equal(bobLists.incoming[0].from.username, "AlicePilot");

  const accepted = await post("/api/friends/respond", { requestId: request.id, accept: true }, bob.token);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).accepted, true);

  const [aliceList, bobList] = await Promise.all([
    fetch(base + "/api/friends", { headers: { authorization: "Bearer " + alice.token } }),
    fetch(base + "/api/friends", { headers: { authorization: "Bearer " + bob.token } })
  ]);
  assert.deepEqual((await aliceList.json()).friends.map((friend) => friend.username), ["BobPilot"]);
  const bobFriends = await bobList.json();
  assert.deepEqual(bobFriends.friends.map((friend) => friend.username), ["AlicePilot"]);

  const removed = await fetch(base + "/api/friends", {
    method: "DELETE",
    headers: { "content-type": "application/json", authorization: "Bearer " + alice.token },
    body: JSON.stringify({ friendId: request.to.id })
  });
  assert.equal(removed.status, 200);
  assert.deepEqual((await (await fetch(base + "/api/friends", { headers: { authorization: "Bearer " + alice.token } })).json()).friends, []);
  assert.deepEqual((await (await fetch(base + "/api/friends", { headers: { authorization: "Bearer " + bob.token } })).json()).friends, []);
});


test("outgoing friend requests can only be cancelled by their sender", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friend-cancel-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(() => service.close());
  const base = `http://127.0.0.1:${address.port}`;
  const register = (username) => fetch(base + "/api/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: "a-long-password-12345" })
  });
  const [senderResponse, recipientResponse] = await Promise.all([register("CancelSender"), register("CancelTarget")]);
  const sender = await senderResponse.json(), recipient = await recipientResponse.json();
  const sent = await fetch(base + "/api/friends/request", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + sender.token },
    body: JSON.stringify({ username: "CancelTarget" })
  });
  assert.equal(sent.status, 201);
  const requestId = (await sent.json()).request.id;
  const forbidden = await fetch(base + "/api/friends/request", {
    method: "DELETE",
    headers: { "content-type": "application/json", authorization: "Bearer " + recipient.token },
    body: JSON.stringify({ requestId })
  });
  assert.equal(forbidden.status, 404);
  const cancelled = await fetch(base + "/api/friends/request", {
    method: "DELETE",
    headers: { "content-type": "application/json", authorization: "Bearer " + sender.token },
    body: JSON.stringify({ requestId })
  });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(await cancelled.json(), { cancelled: true });
  const [senderList, recipientList] = await Promise.all([
    fetch(base + "/api/friends", { headers: { authorization: "Bearer " + sender.token } }),
    fetch(base + "/api/friends", { headers: { authorization: "Bearer " + recipient.token } })
  ]);
  assert.deepEqual((await senderList.json()).outgoing, []);
  assert.deepEqual((await recipientList.json()).incoming, []);
});


test("private friend rooms require an accepted invitation and reject outsiders", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-private-room-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(() => service.close());
  const base = `http://127.0.0.1:${address.port}`;
  const register = (username) => fetch(base + "/api/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: "a-long-password-12345" })
  });
  const [ownerResponse, friendResponse, friendTwoResponse, outsiderResponse] = await Promise.all([
    register("RoomOwner"), register("RoomFriend"), register("RoomFriendTwo"), register("RoomOutsider")
  ]);
  const [owner, friend, friendTwo, outsider] = await Promise.all([ownerResponse.json(), friendResponse.json(), friendTwoResponse.json(), outsiderResponse.json()]);
  const api = (path, token, method = "GET", body) => fetch(base + path, {
    method,
    headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const request = await api("/api/friends/request", owner.token, "POST", { username: "RoomFriend" });
  assert.equal(request.status, 201);
  const requestData = await request.json();
  const acceptedFriendship = await api("/api/friends/respond", friend.token, "POST", { requestId: requestData.request.id, accept: true });
  assert.equal(acceptedFriendship.status, 200);
  const secondRequest = await api("/api/friends/request", owner.token, "POST", { username: "RoomFriendTwo" });
  assert.equal(secondRequest.status, 201);
  const secondRequestData = await secondRequest.json();
  const secondFriendship = await api("/api/friends/respond", friendTwo.token, "POST", { requestId: secondRequestData.request.id, accept: true });
  assert.equal(secondFriendship.status, 200);
  const ownerFriends = await api("/api/friends", owner.token);
  const friendList = (await ownerFriends.json()).friends;
  const friendId = friendList.find((item) => item.username === "RoomFriend").id;
  const friendTwoId = friendList.find((item) => item.username === "RoomFriendTwo").id;
  const inviteResponse = await api("/api/room-invites", owner.token, "POST", { friendId, room: "private-room-w0" });
  assert.equal(inviteResponse.status, 201);
  const invite = (await inviteResponse.json()).invite;
  const secondInviteResponse = await api("/api/room-invites", owner.token, "POST", { friendId: friendTwoId, room: invite.room });
  assert.equal(secondInviteResponse.status, 201);
  const secondInvite = (await secondInviteResponse.json()).invite;
  const pending = await api("/api/room-invites", friend.token);
  assert.equal((await pending.json()).incoming[0].accepted, false);

  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const ownerSocket = await connect(url), friendSocket = await connect(url), friendTwoSocket = await connect(url), outsiderSocket = await connect(url);
  t.after(() => { ownerSocket.close(); friendSocket.close(); friendTwoSocket.close(); outsiderSocket.close(); });
  const ownerWelcome = waitForMessage(ownerSocket, (message) => message.type === "joined");
  ownerSocket.send(JSON.stringify({ type: "join", room: invite.room, token: owner.token, name: "Owner" }));
  await ownerWelcome;

  const friendDenied = waitForMessage(friendSocket, (message) => message.type === "error");
  friendSocket.send(JSON.stringify({ type: "join", room: invite.room, token: friend.token, name: "Friend" }));
  assert.equal((await friendDenied).code, "private_room_invite_required");
  const outsiderDenied = waitForMessage(outsiderSocket, (message) => message.type === "error");
  outsiderSocket.send(JSON.stringify({ type: "join", room: invite.room, token: outsider.token, name: "Outsider" }));
  assert.equal((await outsiderDenied).code, "private_room_invite_required");

  const accepted = await api("/api/room-invites/accept", friend.token, "POST", { inviteId: invite.id });
  assert.equal(accepted.status, 200);
  const acceptedSecond = await api("/api/room-invites/accept", friendTwo.token, "POST", { inviteId: secondInvite.id });
  assert.equal(acceptedSecond.status, 200);
  const ownerSeesFriend = waitForMessage(ownerSocket, (message) => message.type === "player-joined");
  const friendWelcome = waitForMessage(friendSocket, (message) => message.type === "joined");
  friendSocket.send(JSON.stringify({ type: "join", room: invite.room, token: friend.token, name: "Friend" }));
  assert.equal((await friendWelcome).room, invite.room);
  await ownerSeesFriend;
  const ownerSeesSecondFriend = waitForMessage(ownerSocket, (message) => message.type === "player-joined");
  const secondFriendWelcome = waitForMessage(friendTwoSocket, (message) => message.type === "joined");
  friendTwoSocket.send(JSON.stringify({ type: "join", room: invite.room, token: friendTwo.token, name: "Friend Two" }));
  assert.equal((await secondFriendWelcome).room, invite.room);
  await ownerSeesSecondFriend;
  const onlineStatus = await api("/api/friends", owner.token);
  assert.equal((await onlineStatus.json()).friends.filter((item) => item.online).length, 2);
  const friendClosed = once(friendSocket, "close");
  friendSocket.close();
  await friendClosed;
  const stillOnlineStatus = await api("/api/friends", owner.token);
  assert.equal((await stillOnlineStatus.json()).friends.find((item) => item.username === "RoomFriendTwo").online, true);
  const secondFriendClosed = once(friendTwoSocket, "close");
  friendTwoSocket.close();
  await secondFriendClosed;
  const offlineStatus = await api("/api/friends", owner.token);
  assert.equal((await offlineStatus.json()).friends.filter((item) => item.online).length, 0);

  const revoked = await api("/api/room-invites", owner.token, "DELETE", { inviteId: invite.id });
  assert.equal(revoked.status, 200);
  const ownerRoomList = await api("/api/room-invites", owner.token);
  assert.equal((await ownerRoomList.json()).outgoing.some((item) => item.id === invite.id && item.revoked), true);
  const friendAfterRevocation = await connect(url);
  t.after(() => friendAfterRevocation.close());
  const afterRevocation = waitForMessage(friendAfterRevocation, (message) => message.type === "error");
  friendAfterRevocation.send(JSON.stringify({ type: "join", room: invite.room, token: friend.token, name: "Friend" }));
  assert.equal((await afterRevocation).code, "private_room_invite_required");
  const retainedFriend = await connect(url);
  t.after(() => retainedFriend.close());
  const friendTwoRejoin = waitForMessage(retainedFriend, (message) => message.type === "joined");
  retainedFriend.send(JSON.stringify({ type: "join", room: invite.room, token: friendTwo.token, name: "Friend Two" }));
  assert.equal((await friendTwoRejoin).room, invite.room);
  const ownerRejoin = await connect(url);
  t.after(() => ownerRejoin.close());
  const ownerRejoinWelcome = waitForMessage(ownerRejoin, (message) => message.type === "joined");
  ownerRejoin.send(JSON.stringify({ type: "join", room: invite.room, token: owner.token, name: "Owner" }));
  assert.equal((await ownerRejoinWelcome).room, invite.room);
});


test("accepted private room members keep access after the invitation expires", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-private-expiry-"));
  const authFilePath = join(directory, "accounts.json");
  let service = createMultiplayerServer({ authFilePath });
  let address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  let base = `http://127.0.0.1:${address.port}`;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-password-12345" })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const [owner, acceptedFriend, pendingFriend, outsider] = await Promise.all([
    register("ExpiryOwner"), register("ExpiryFriend"), register("ExpiryPending"), register("ExpiryOutsider")
  ]);
  const api = (path, token, method = "GET", body) => fetch(base + path, {
    method,
    headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const makeFriend = async (username, token) => {
    const request = await api("/api/friends/request", owner.token, "POST", { username });
    assert.equal(request.status, 201);
    const payload = await request.json();
    const accepted = await api("/api/friends/respond", token, "POST", { requestId: payload.request.id, accept: true });
    assert.equal(accepted.status, 200);
  };
  await makeFriend("ExpiryFriend", acceptedFriend.token);
  await makeFriend("ExpiryPending", pendingFriend.token);
  const friendList = await api("/api/friends", owner.token);
  const friends = (await friendList.json()).friends;
  const acceptedInviteResponse = await api("/api/room-invites", owner.token, "POST", {
    friendId: friends.find((item) => item.username === "ExpiryFriend").id, room: "accepted-expiry-w0"
  });
  assert.equal(acceptedInviteResponse.status, 201);
  const acceptedInvite = (await acceptedInviteResponse.json()).invite;
  const accepted = await api("/api/room-invites/accept", acceptedFriend.token, "POST", { inviteId: acceptedInvite.id });
  assert.equal(accepted.status, 200);
  const acceptedAgain = await api("/api/room-invites/accept", acceptedFriend.token, "POST", { inviteId: acceptedInvite.id });
  assert.equal(acceptedAgain.status, 200);
  assert.deepEqual(await acceptedAgain.json(), await accepted.json());

  const pendingInviteResponse = await api("/api/room-invites", owner.token, "POST", {
    friendId: friends.find((item) => item.username === "ExpiryPending").id, room: "pending-expiry-w0"
  });
  assert.equal(pendingInviteResponse.status, 201);
  const pendingInvite = (await pendingInviteResponse.json()).invite;

  await service.close();
  const persisted = JSON.parse(await readFile(authFilePath, "utf8"));
  for (const invite of persisted.roomInvites) {
    if (invite.id === acceptedInvite.id || invite.id === pendingInvite.id) invite.expiresAt = Date.now() - 1000;
  }
  await writeFile(authFilePath, JSON.stringify(persisted));
  service = createMultiplayerServer({ authFilePath });
  address = await service.listen();
  base = `http://127.0.0.1:${address.port}`;

  const login = async (username) => {
    const response = await fetch(base + "/api/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-password-12345" })
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const [ownerSession, acceptedSession, pendingSession, outsiderSession] = await Promise.all([
    login("ExpiryOwner"), login("ExpiryFriend"), login("ExpiryPending"), login("ExpiryOutsider")
  ]);
  const acceptedList = await api("/api/room-invites", acceptedSession.token);
  assert.equal((await acceptedList.json()).incoming.some((item) => item.id === acceptedInvite.id && item.accepted), true);
  const acceptedAfterExpiry = await api("/api/room-invites/accept", acceptedSession.token, "POST", { inviteId: acceptedInvite.id });
  assert.equal(acceptedAfterExpiry.status, 200);
  assert.equal((await acceptedAfterExpiry.json()).room, acceptedInvite.room);
  const ownerInviteList = await api("/api/room-invites", ownerSession.token);
  assert.equal((await ownerInviteList.json()).outgoing.some((item) => item.id === pendingInvite.id && item.expired), true);
  const expiredAccept = await api("/api/room-invites/accept", pendingSession.token, "POST", { inviteId: pendingInvite.id });
  assert.equal(expiredAccept.status, 404);

  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const ownerSocket = await connect(url), acceptedSocket = await connect(url), ownerPendingSocket = await connect(url), pendingSocket = await connect(url), outsiderSocket = await connect(url);
  t.after(() => { ownerSocket.close(); acceptedSocket.close(); ownerPendingSocket.close(); pendingSocket.close(); outsiderSocket.close(); });
  const ownerJoined = waitForMessage(ownerSocket, (message) => message.type === "joined");
  ownerSocket.send(JSON.stringify({ type: "join", room: acceptedInvite.room, token: ownerSession.token }));
  await ownerJoined;
  const friendJoined = waitForMessage(acceptedSocket, (message) => message.type === "joined");
  acceptedSocket.send(JSON.stringify({ type: "join", room: acceptedInvite.room, token: acceptedSession.token }));
  assert.equal((await friendJoined).room, acceptedInvite.room);
  const ownerKeepsRoom = waitForMessage(ownerPendingSocket, (message) => message.type === "joined");
  ownerPendingSocket.send(JSON.stringify({ type: "join", room: pendingInvite.room, token: ownerSession.token }));
  assert.equal((await ownerKeepsRoom).room, pendingInvite.room);

  const pendingDenied = waitForMessage(pendingSocket, (message) => message.type === "error");
  pendingSocket.send(JSON.stringify({ type: "join", room: pendingInvite.room, token: pendingSession.token }));
  assert.equal((await pendingDenied).code, "private_room_invite_required");
  const outsiderDenied = waitForMessage(outsiderSocket, (message) => message.type === "error");
  outsiderSocket.send(JSON.stringify({ type: "join", room: acceptedInvite.room, token: outsiderSession.token }));
  assert.equal((await outsiderDenied).code, "private_room_invite_required");
});


test("multiplayer quick chat relays preset phrases and uses the injected cooldown clock", async (t) => {
  let currentTime = 5000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url), second = await connect(url);
  t.after(() => { first.close(); second.close(); });
  const firstJoined = waitForMessage(first, (message) => message.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "quick-chat-room", name: "First" }));
  await firstJoined;
  const secondJoined = waitForMessage(second, (message) => message.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "quick-chat-room", name: "Second" }));
  await secondJoined;

  const firstEcho = waitForMessage(first, (message) => message.type === "quick-chat" && message.key === "hello");
  const peerEcho = waitForMessage(second, (message) => message.type === "quick-chat" && message.key === "hello");
  first.send(JSON.stringify({ type: "quick-chat", key: "hello" }));
  const [sent, received] = await Promise.all([firstEcho, peerEcho]);
  assert.equal(sent.text, "Hello!");
  assert.equal(received.name, "First");

  const sender = [...service.clients].find((client) => client.name === "First");
  assert.equal(sender.lastQuickChatAt, 5000);

  currentTime = 6199;
  const limited = waitForMessage(first, (message) => message.type === "error" && message.code === "quick_chat_cooldown");
  first.send(JSON.stringify({ type: "quick-chat", key: "gg" }));
  assert.equal((await limited).code, "quick_chat_cooldown");

  currentTime = 6200;
  const nextEcho = waitForMessage(second, (message) => message.type === "quick-chat" && message.key === "gg");
  first.send(JSON.stringify({ type: "quick-chat", key: "gg" }));
  assert.equal((await nextEcho).text, "Good game!");
  assert.equal(sender.lastQuickChatAt, 6200);
});


test("private room invitations enforce fifteen seats per room, not per owner", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-capacity-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const password = "a-long-password-12345";
  const owner = await store.register("CapacityOwner", password);
  const accounts = [];
  for (let index = 1; index <= 16; index += 1) {
    const username = "CapacityFriend" + index;
    const account = await store.register(username, password);
    accounts.push({ username, account });
    const request = await store.requestFriend(owner.token, username);
    await store.respondFriendRequest(account.token, request.id, true);
  }
  const friends = (await store.listFriends(owner.token)).friends;
  const room = "capacity-room-w0";
  for (let index = 0; index < 15; index += 1) {
    const friend = friends.find((item) => item.username === accounts[index].username);
    const invite = await store.createRoomInvite(owner.token, friend.id, room);
    assert.equal(invite.room, room);
  }
  const sixteenth = friends.find((item) => item.username === accounts[15].username);
  await assert.rejects(
    store.createRoomInvite(owner.token, sixteenth.id, room),
    (error) => error.code === "room_player_limit"
  );
  const secondRoomInvite = await store.createRoomInvite(owner.token, sixteenth.id, "capacity-room-two-w0");
  assert.equal(secondRoomInvite.to.username, accounts[15].username);
});


test("concurrent registrations cannot overwrite the same username", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-register-race-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const results = await Promise.allSettled([
    store.register("RacePilot", "a-long-password-for-racer-one"),
    store.register("racepilot", "a-long-password-for-racer-two")
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected");
  assert.equal(rejected.reason.code, "username_unavailable");
  const database = JSON.parse(await readFile(filePath, "utf8"));
  assert.equal(Object.keys(database.accounts).length, 1);
  assert.equal(database.accounts.racepilot.username.toLowerCase(), "racepilot");
});


test("published creator worlds are public, editable by owners, and removable", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-published-worlds-"));
  const authFilePath = join(directory, "accounts.json");
  let service = createMultiplayerServer({ authFilePath });
  let address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  let base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-password-12345" })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const owner = await register("WorldBuilder");
  const outsider = await register("WorldVisitor");
  const project = { name: "Crystal Garden", description: "A tiny test scene", genre: "Adventure", thumbnail: "data:image/jpeg;base64,ZmFrZQ==", objects: [
    { type: "box", name: "Starter Cube", x: 0, y: 1, z: 0, scale: 1, rotationY: 90, color: "#67dfff" },
    { type: "sphere", name: "Moon", x: 2, y: 2, z: -1, scale: 1.5, rotationY: 45, color: "#ffb86b" },
    { type: "spawn", name: "Spawn Point", x: 0, y: 1, z: 4, scale: 1, rotationY: 0, color: "#6ee7a8" },
    { type: "checkpoint", name: "Middle Checkpoint", x: 0, y: 1, z: -6, scale: 1, rotationY: 0, color: "#9d82ff" },
    { type: "star", name: "Collectible Star", x: 1, y: 1.2, z: -10, scale: 1, rotationY: 30, color: "#ffb86b" },
    { type: "key", name: "Puzzle Key", x: -1, y: 1.2, z: -11, scale: 1, rotationY: 0, color: "#ffe36b" },
    { type: "door", name: "Locked Door", x: 0, y: 2, z: -12, scale: 1, rotationY: 0, color: "#68788e" },
    { type: "goal", name: "Finish Gate", x: 0, y: 2, z: -14, scale: 1, rotationY: 0, color: "#67dfff" },
    { type: "hazard", name: "Reset Zone", x: 2, y: 0.12, z: -8, scale: 1, rotationY: 0, color: "#ff7c8f" }
  ] };
  const publish = await fetch(base + "/api/worlds", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ project })
  });
  assert.equal(publish.status, 201);
  const published = (await publish.json()).world;
  assert.equal(published.name, "Crystal Garden");
  assert.equal(published.objectCount, 9);

  const catalog = await fetch(base + "/api/worlds");
  assert.equal(catalog.status, 200);
  const catalogWorld = (await catalog.json()).worlds.find((world) => world.id === published.id);
  assert.ok(catalogWorld);
  assert.equal(catalogWorld.thumbnail, project.thumbnail);
  assert.equal(catalogWorld.genre, "Adventure");
  const detail = await fetch(base + "/api/worlds/" + published.id);
  assert.equal(detail.status, 200);
  const detailWorld = (await detail.json()).world;
  assert.deepEqual(detailWorld.objects.map((item) => item.type), ["box", "sphere", "spawn", "checkpoint", "star", "key", "door", "goal", "hazard"]);
  assert.equal(detailWorld.objects[0].rotationY, 90);
  assert.equal(detailWorld.objects[1].rotationY, 45);
  assert.equal(detailWorld.objects[2].name, "Spawn Point");
  assert.equal(detailWorld.objects[3].name, "Middle Checkpoint");
  assert.equal(detailWorld.objects[4].name, "Collectible Star");
  assert.equal(detailWorld.objects[5].name, "Finish Gate");
  assert.equal(detailWorld.objects[6].name, "Reset Zone");
  assert.equal(detailWorld.thumbnail, project.thumbnail);
  assert.equal(detailWorld.genre, "Adventure");

  const update = await fetch(base + "/api/worlds", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ project: { ...project, id: published.id, name: "Crystal Garden Updated" } })
  });
  assert.equal(update.status, 201);
  assert.equal((await update.json()).world.id, published.id);

  const invalid = await fetch(base + "/api/worlds", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ project: { ...project, objects: [{ type: "box", x: 999, y: 1, z: 0, scale: 1, color: "#ffffff" }] } })
  });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error, "invalid_creator_object");
  const unsupportedType = await fetch(base + "/api/worlds", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ project: { ...project, objects: [{ type: "script", x: 0, y: 1, z: 0, scale: 1, color: "#ffffff" }] } })
  });
  assert.equal(unsupportedType.status, 400);
  assert.equal((await unsupportedType.json()).error, "invalid_creator_object");
  const invalidRotation = await fetch(base + "/api/worlds", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ project: { ...project, objects: [{ type: "box", x: 0, y: 1, z: 0, scale: 1, rotationY: 361, color: "#ffffff" }] } })
  });
  assert.equal(invalidRotation.status, 400);
  assert.equal((await invalidRotation.json()).error, "invalid_creator_object");
  const invalidThumbnail = await fetch(base + "/api/worlds", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ project: { ...project, thumbnail: "data:image/svg+xml;base64,PHN2Zy8+" } })
  });
  assert.equal(invalidThumbnail.status, 400);
  assert.equal((await invalidThumbnail.json()).error, "invalid_world_thumbnail");
  const invalidGenre = await fetch(base + "/api/worlds", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ project: { ...project, genre: "NotAValidGenre" } })
  });
  assert.equal(invalidGenre.status, 400);
  assert.equal((await invalidGenre.json()).error, "invalid_world_genre");

  const strangerDelete = await fetch(base + "/api/worlds", {
    method: "DELETE", headers: { "content-type": "application/json", authorization: "Bearer " + outsider.token },
    body: JSON.stringify({ id: published.id })
  });
  assert.equal(strangerDelete.status, 404);

  await service.close();
  service = createMultiplayerServer({ authFilePath });
  address = await service.listen();
  base = "http://127.0.0.1:" + address.port;
  const afterRestart = await fetch(base + "/api/worlds/" + published.id);
  assert.equal(afterRestart.status, 200);
  const persistedWorld = (await afterRestart.json()).world;
  assert.equal(persistedWorld.name, "Crystal Garden Updated");
  assert.equal(persistedWorld.thumbnail, project.thumbnail);
  assert.equal(persistedWorld.genre, "Adventure");
  assert.deepEqual(persistedWorld.objects.map((item) => item.type), ["box", "sphere", "spawn", "checkpoint", "star", "goal", "hazard"]);
  const ownerLogin = await fetch(base + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "WorldBuilder", password: "a-long-password-12345" })
  });
  assert.equal(ownerLogin.status, 200);
  const ownerAfterRestart = await ownerLogin.json();
  const removed = await fetch(base + "/api/worlds", {
    method: "DELETE", headers: { "content-type": "application/json", authorization: "Bearer " + ownerAfterRestart.token },
    body: JSON.stringify({ id: published.id })
  });
  assert.equal(removed.status, 200);
  const missing = await fetch(base + "/api/worlds/" + published.id);
  assert.equal(missing.status, 404);
});

test("private Creator Studio cloud drafts are account-scoped and survive server restarts", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-cloud-drafts-"));
  const authFilePath = join(directory, "accounts.json");
  let service = createMultiplayerServer({ authFilePath });
  let address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  let base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "long-password-12345" })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const owner = await register("CloudDraftOwner");
  const visitor = await register("CloudDraftVisitor");
  const project = {
    name: "Private Obby Draft", description: "Not published yet", genre: "Obby",
    thumbnail: "data:image/jpeg;base64,ZmFrZQ==",
    objects: [
      { type: "spawn", name: "Start", x: 0, y: 1, z: 4, scale: 1, color: "#6ee7a8" },
      { type: "star", name: "Collectible", x: 0, y: 1.2, z: -4, scale: 1, color: "#ffb86b" },
      { type: "checkpoint", name: "Middle", x: 0, y: 1, z: -8, scale: 1, color: "#9d82ff" },
      { type: "key", name: "Puzzle Key", x: 0, y: 1.2, z: -10, scale: 1, color: "#ffe36b" },
      { type: "door", name: "Locked Door", x: 0, y: 2, z: -11, scale: 1, color: "#68788e" },
      { type: "goal", name: "Finish", x: 0, y: 2, z: -12, scale: 1, color: "#67dfff" },
      { type: "hazard", name: "Reset Zone", x: 2, y: .12, z: -6, scale: 1, color: "#ff7c8f" }
    ]
  };
  const save = async (token, payload) => fetch(base + "/api/creator-projects", {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body: JSON.stringify({ project: payload })
  });
  const saved = await save(owner.token, project);
  assert.equal(saved.status, 200);
  const draft = (await saved.json()).project;
  assert.equal(draft.objectCount, 7);
  assert.equal(draft.name, project.name);

  const ownerList = await fetch(base + "/api/creator-projects", { headers: { authorization: "Bearer " + owner.token } });
  assert.equal(ownerList.status, 200);
  assert.equal((await ownerList.json()).projects.length, 1);
  const visitorList = await fetch(base + "/api/creator-projects", { headers: { authorization: "Bearer " + visitor.token } });
  assert.equal((await visitorList.json()).projects.length, 0);

  const privateDetail = await fetch(base + "/api/creator-projects/" + draft.id, { headers: { authorization: "Bearer " + owner.token } });
  assert.equal(privateDetail.status, 200);
  assert.deepEqual((await privateDetail.json()).project.objects.map((item) => item.type), ["spawn", "star", "checkpoint", "key", "door", "goal", "hazard"]);
  const leakedDetail = await fetch(base + "/api/creator-projects/" + draft.id, { headers: { authorization: "Bearer " + visitor.token } });
  assert.equal(leakedDetail.status, 404);

  const updated = await save(owner.token, { ...project, id: draft.id, name: "Private Obby Draft v2" });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).project.id, draft.id);
  const invalid = await save(owner.token, { ...project, objects: [{ type: "script", x: 0, y: 1, z: 0, scale: 1, color: "#ffffff" }] });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error, "invalid_creator_object");

  await service.close();
  service = createMultiplayerServer({ authFilePath });
  address = await service.listen();
  base = "http://127.0.0.1:" + address.port;
  const ownerLogin = await fetch(base + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "CloudDraftOwner", password: "long-password-12345" })
  });
  assert.equal(ownerLogin.status, 200);
  const ownerAfterRestart = await ownerLogin.json();
  const restoredList = await fetch(base + "/api/creator-projects", { headers: { authorization: "Bearer " + ownerAfterRestart.token } });
  const restoredProjects = (await restoredList.json()).projects;
  assert.equal(restoredProjects.length, 1);
  assert.equal(restoredProjects[0].name, "Private Obby Draft v2");
  const restoredDetail = await fetch(base + "/api/creator-projects/" + draft.id, { headers: { authorization: "Bearer " + ownerAfterRestart.token } });
  assert.equal(restoredDetail.status, 200);
  assert.equal((await restoredDetail.json()).project.objects[6].type, "hazard");

  const visitorLogin = await fetch(base + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "CloudDraftVisitor", password: "long-password-12345" })
  });
  const visitorAfterRestart = await visitorLogin.json();
  const strangerDelete = await fetch(base + "/api/creator-projects", {
    method: "DELETE", headers: { "content-type": "application/json", authorization: "Bearer " + visitorAfterRestart.token },
    body: JSON.stringify({ id: draft.id })
  });
  assert.equal(strangerDelete.status, 404);

  const removed = await fetch(base + "/api/creator-projects", {
    method: "DELETE", headers: { "content-type": "application/json", authorization: "Bearer " + ownerAfterRestart.token },
    body: JSON.stringify({ id: draft.id })
  });
  assert.equal(removed.status, 200);
  const empty = await fetch(base + "/api/creator-projects", { headers: { authorization: "Bearer " + ownerAfterRestart.token } });
  assert.equal((await empty.json()).projects.length, 0);
});

test("stale private Creator Studio drafts cannot overwrite a newer cloud revision", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-cloud-revision-conflict-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const owner = await store.register("CloudRevisionGuard", "a-long-password-for-cloud-revision");

  const original = await store.saveCreatorProject(owner.token, {
    name: "First Private Draft",
    description: "Original cloud copy",
    genre: "Adventure",
    objects: []
  });
  assert.equal(original.revision, 1);

  const updated = await store.saveCreatorProject(owner.token, {
    id: original.id,
    revision: original.revision,
    name: "Second Private Draft",
    description: "Newer cloud copy",
    genre: "Adventure",
    objects: []
  });
  assert.equal(updated.revision, 2);

  await assert.rejects(
    store.saveCreatorProject(owner.token, {
      id: original.id,
      revision: original.revision,
      name: "Stale Private Draft",
      description: "An older device must not replace revision two",
      genre: "Adventure",
      objects: []
    }),
    (error) => error.code === "creator_draft_conflict" && error.status === 409
  );

  const current = await store.getCreatorProject(owner.token, original.id);
  assert.equal(current.name, "Second Private Draft");
  assert.equal(current.revision, 2);
  assert.equal(current.description, "Newer cloud copy");
});

test("private cloud draft IDs cannot be used by another account to overwrite a draft", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-cloud-owner-boundary-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const owner = await store.register("DraftOwnerAlpha", "a-long-password-for-owner-alpha");
  const other = await store.register("DraftOwnerBeta", "a-long-password-for-owner-beta");
  const original = await store.saveCreatorProject(owner.token, {
    name: "Owner Only World",
    description: "Must remain private to its creator",
    genre: "Adventure",
    objects: []
  });

  await assert.rejects(
    store.saveCreatorProject(other.token, {
      id: original.id,
      revision: original.revision,
      name: "Unauthorized Replacement",
      description: "Another account must not overwrite this draft",
      genre: "Adventure",
      objects: []
    }),
    (error) => error.code === "creator_project_not_found" && error.status === 404
  );

  const unchanged = await store.getCreatorProject(owner.token, original.id);
  assert.equal(unchanged.name, "Owner Only World");
  assert.equal(unchanged.description, "Must remain private to its creator");
  assert.equal(unchanged.revision, 1);
  assert.equal((await store.listCreatorProjects(other.token)).length, 0);
});

test("simultaneous private cloud draft updates accept only one writer for a revision", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-cloud-concurrent-revision-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const owner = await store.register("CloudRaceGuard", "a-long-password-for-cloud-race");
  const initial = await store.saveCreatorProject(owner.token, {
    name: "Shared Starting Draft",
    description: "Revision one",
    genre: "Adventure",
    objects: []
  });
  assert.equal(initial.revision, 1);

  const competingUpdates = await Promise.allSettled([
    store.saveCreatorProject(owner.token, {
      id: initial.id, revision: initial.revision,
      name: "Writer Alpha", description: "First competing save",
      genre: "Adventure", objects: []
    }),
    store.saveCreatorProject(owner.token, {
      id: initial.id, revision: initial.revision,
      name: "Writer Beta", description: "Second competing save",
      genre: "Adventure", objects: []
    })
  ]);

  const accepted = competingUpdates.filter((result) => result.status === "fulfilled");
  const rejected = competingUpdates.filter((result) => result.status === "rejected");
  assert.equal(accepted.length, 1, "exactly one writer should advance the revision");
  assert.equal(rejected.length, 1, "the stale competing writer should receive a conflict");
  assert.equal(rejected[0].reason.code, "creator_draft_conflict");
  assert.equal(rejected[0].reason.status, 409);

  const current = await store.getCreatorProject(owner.token, initial.id);
  assert.equal(current.revision, 2);
  assert.equal(current.name, accepted[0].value.name);
  assert.equal(current.description, accepted[0].value.description);
});

test("creator accounts can publish at most five public worlds", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-world-quota-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const owner = await store.register("WorldQuotaOwner", "a-long-password-for-world-quota");
  const published = [];
  for (let index = 1; index <= 5; index += 1) {
    published.push(await store.publishWorld(owner.token, {
      name: "Quota World " + index, description: "", objects: []
    }));
  }
  assert.equal(published.length, 5);
  await assert.rejects(
    store.publishWorld(owner.token, { name: "Sixth World", description: "", objects: [] }),
    (error) => error.code === "creator_publish_limit"
  );
  const catalog = await store.listPublishedWorlds();
  assert.equal(catalog.filter((world) => world.ownerName === "WorldQuotaOwner").length, 5);
});

test("account database refuses a newer primary schema instead of restoring an older backup", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-newer-schema-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  await store.register("SchemaGuardPilot", "a-long-password-for-schema-guard");

  const backupPath = filePath + ".bak";
  const validBackup = JSON.parse(await readFile(backupPath, "utf8"));
  assert.equal(validBackup.version, 1);

  const newerPrimary = { ...validBackup, version: 2, futureField: { preserve: true } };
  await writeFile(filePath, JSON.stringify(newerPrimary), "utf8");

  const newerStore = createAuthStore({ filePath });
  await assert.rejects(
    newerStore.login("SchemaGuardPilot", "a-long-password-for-schema-guard"),
    (error) => error.code === "unsupported_store_version"
  );

  const unchangedPrimary = JSON.parse(await readFile(filePath, "utf8"));
  assert.equal(unchangedPrimary.version, 2);
  assert.deepEqual(unchangedPrimary.futureField, { preserve: true });
  const unchangedBackup = JSON.parse(await readFile(backupPath, "utf8"));
  assert.equal(unchangedBackup.version, 1);
});

test("account database restores the last verified backup when the primary file is corrupted", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-backup-restore-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });

  const first = await store.register("BackupRestoreOne", "a-long-password-for-backup-one");
  await store.register("BackupRestoreTwo", "a-long-password-for-backup-two");

  const backupPath = filePath + ".bak";
  const backup = JSON.parse(await readFile(backupPath, "utf8"));
  assert.equal(Object.values(backup.accounts).some((account) => account.username === first.username), true);
  assert.equal(Object.values(backup.accounts).some((account) => account.username === "BackupRestoreTwo"), false);

  await writeFile(filePath, "{corrupted primary database", "utf8");
  const recoveredStore = createAuthStore({ filePath });
  const recovered = await recoveredStore.login(first.username, "a-long-password-for-backup-one");
  assert.equal(recovered.username, first.username);

  const restoredPrimary = JSON.parse(await readFile(filePath, "utf8"));
  assert.equal(Object.values(restoredPrimary.accounts).some((account) => account.username === first.username), true);
  assert.equal(Object.values(restoredPrimary.accounts).some((account) => account.username === "BackupRestoreTwo"), false);
});

test("account database rejects recovery when both primary and backup are invalid", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-invalid-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const primaryContent = "{broken primary";
  const backupContent = "{broken backup";
  await writeFile(filePath, primaryContent, "utf8");
  await writeFile(filePath + ".bak", backupContent, "utf8");

  const store = createAuthStore({ filePath });
  await assert.rejects(
    store.login("NoRecoveryAccount", "a-long-password-for-no-recovery"),
    (error) => error instanceof SyntaxError
  );

  assert.equal(await readFile(filePath, "utf8"), primaryContent);
  assert.equal(await readFile(filePath + ".bak", "utf8"), backupContent);
});

test("account database refuses a newer backup schema instead of restoring it over a corrupt primary", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-newer-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  await store.register("BackupSchemaPilot", "a-long-password-for-backup-schema");

  const backupPath = filePath + ".bak";
  const backup = JSON.parse(await readFile(backupPath, "utf8"));
  const futureBackup = { ...backup, version: 2, futureField: { preserve: true } };
  await writeFile(backupPath, JSON.stringify(futureBackup), "utf8");
  const corruptPrimary = "{corrupted primary must remain untouched";
  await writeFile(filePath, corruptPrimary, "utf8");

  await assert.rejects(
    createAuthStore({ filePath }).login("BackupSchemaPilot", "a-long-password-for-backup-schema"),
    (error) => error.code === "unsupported_store_version"
  );
  assert.equal(await readFile(filePath, "utf8"), corruptPrimary);
  assert.deepEqual(JSON.parse(await readFile(backupPath, "utf8")), futureBackup);
});

test("account database rejects a structurally invalid backup without overwriting the primary", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-invalid-structure-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const corruptPrimary = "{corrupted primary database";
  const invalidBackup = JSON.stringify({ version: 1, accounts: [], friendRequests: [] });
  await writeFile(filePath, corruptPrimary, "utf8");
  await writeFile(filePath + ".bak", invalidBackup, "utf8");

  await assert.rejects(
    createAuthStore({ filePath }).login("InvalidBackupPilot", "a-long-password-for-invalid-backup"),
    (error) => error instanceof SyntaxError
  );
  assert.equal(await readFile(filePath, "utf8"), corruptPrimary);
  assert.equal(await readFile(filePath + ".bak", "utf8"), invalidBackup);
});

test("account database rejects a backup containing an invalid account record", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-invalid-record-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const corruptPrimary = "{corrupted primary database";
  const invalidBackup = JSON.stringify({
    version: 1,
    accounts: {
      invalidpilot: {
        id: "invalid-account-id",
        username: "InvalidPilot",
        salt: "not-a-valid-salt",
        passwordHash: "not-a-valid-password-hash"
      }
    },
    friendRequests: [],
    roomInvites: [],
    publishedWorlds: [],
    creatorProjects: [],
    worldReports: []
  });
  await writeFile(filePath, corruptPrimary, "utf8");
  await writeFile(filePath + ".bak", invalidBackup, "utf8");

  await assert.rejects(
    createAuthStore({ filePath }).login("InvalidPilot", "a-long-password-for-invalid-backup-record"),
    (error) => error instanceof SyntaxError
  );
  assert.equal(await readFile(filePath, "utf8"), corruptPrimary);
  assert.equal(await readFile(filePath + ".bak", "utf8"), invalidBackup);
});

test("account database recovers from an oversized primary using a size-valid backup", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-oversized-primary-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const initialStore = createAuthStore({ filePath });
  const account = await initialStore.register("SizeRecoveryPilot", "a-long-password-for-size-recovery");
  const backupPath = filePath + ".bak";
  const verifiedBackup = await readFile(backupPath, "utf8");
  assert.ok(Buffer.byteLength(verifiedBackup, "utf8") < 1024);

  await writeFile(filePath, "x".repeat(1025), "utf8");
  const recovered = await createAuthStore({ filePath, maxDatabaseFileBytes: 1024 })
    .login(account.username, "a-long-password-for-size-recovery");
  assert.equal(recovered.username, account.username);
  assert.equal(await readFile(filePath, "utf8"), verifiedBackup);
  assert.equal(await readFile(backupPath, "utf8"), verifiedBackup);
});

test("account database rejects a directory at the primary path and recovers from its backup", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-directory-primary-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const initialStore = createAuthStore({ filePath });
  const account = await initialStore.register("DirectoryRecoveryPilot", "a-long-password-for-directory-recovery");
  const backupPath = filePath + ".bak";
  const backupBefore = await readFile(backupPath, "utf8");

  await rm(filePath);
  await mkdir(filePath);
  const recovered = await createAuthStore({ filePath }).login(
    account.username,
    "a-long-password-for-directory-recovery"
  );
  assert.equal(recovered.username, account.username);
  assert.equal((await stat(filePath)).isFile(), true);
  assert.equal(await readFile(filePath, "utf8"), backupBefore);
  assert.equal(await readFile(backupPath, "utf8"), backupBefore);
});

test("account database reports recovery failure when the restored primary cannot be replaced", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-restore-failure-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  await store.register("RestoreFailurePilot", "a-long-password-for-restore-failure");
  const backupPath = filePath + ".bak";
  const backup = JSON.parse(await readFile(backupPath, "utf8"));
  assert.equal(backup.version, 1);

  await rm(filePath);
  await mkdir(filePath);
  await assert.rejects(
    createAuthStore({ filePath }).login("RestoreFailurePilot", "a-long-password-for-restore-failure"),
    (error) => error.message === "account_store_recovery_failed"
  );

  assert.equal((await stat(filePath)).isDirectory(), true);
  assert.deepEqual(JSON.parse(await readFile(backupPath, "utf8")), backup);
});

test("account writes preserve the last verified backup when the primary becomes invalid", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-preserve-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  await store.register("BackupPreservePilot", "a-long-password-for-backup-preserve");
  const backupPath = filePath + ".bak";
  const verifiedBackup = await readFile(backupPath, "utf8");

  await writeFile(filePath, "{externally corrupted primary", "utf8");
  await assert.rejects(
    store.register("BackupPreserveNext", "a-long-password-for-backup-next"),
    (error) => error instanceof SyntaxError
  );

  assert.equal(await readFile(filePath, "utf8"), "{externally corrupted primary");
  assert.equal(await readFile(backupPath, "utf8"), verifiedBackup);
  const recovered = await createAuthStore({ filePath }).login("BackupPreservePilot", "a-long-password-for-backup-preserve");
  assert.equal(recovered.username, "BackupPreservePilot");
  assert.equal(await readFile(backupPath, "utf8"), verifiedBackup);
});

test("account database size limits reject writes without changing primary or backup", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-write-size-limit-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const initialStore = createAuthStore({ filePath });
  await initialStore.register("SizeLimitFirst", "a-long-password-for-size-limit-one");
  await initialStore.register("SizeLimitSecond", "a-long-password-for-size-limit-two");

  const primaryBefore = await readFile(filePath, "utf8");
  const backupBefore = await readFile(filePath + ".bak", "utf8");
  const maxDatabaseFileBytes = Buffer.byteLength(primaryBefore, "utf8");
  const limitedStore = createAuthStore({ filePath, maxDatabaseFileBytes });

  await assert.rejects(
    limitedStore.register("SizeLimitThird", "a-long-password-for-size-limit-three"),
    (error) => error.message === "QUANTA account database exceeds the size limit"
  );
  assert.equal(await readFile(filePath, "utf8"), primaryBefore);
  assert.equal(await readFile(filePath + ".bak", "utf8"), backupBefore);

  const persisted = JSON.parse(await readFile(filePath, "utf8"));
  assert.deepEqual(
    Object.values(persisted.accounts).map((account) => account.username).sort(),
    ["SizeLimitFirst", "SizeLimitSecond"]
  );
});

test("account store recovers from a failed disk write and retries registration", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-write-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const parent = join(directory, "data");
  const filePath = join(parent, "accounts.json");
  await mkdir(parent, { recursive: true });
  const store = createAuthStore({ filePath });
  await assert.rejects(store.login("RetryPilot", "a-long-password-for-retry"), (error) => error.code === "invalid_credentials");
  await rm(parent, { recursive: true, force: true });
  await writeFile(parent, "blocking parent path");
  await assert.rejects(store.register("RetryPilot", "a-long-password-for-retry"));
  await assert.rejects(store.login("RetryPilot", "a-long-password-for-retry"), (error) => error.code === "invalid_credentials");
  await rm(parent);
  const created = await store.register("RetryPilot", "a-long-password-for-retry");
  assert.equal(created.username, "RetryPilot");
  const database = JSON.parse(await readFile(filePath, "utf8"));
  assert.equal(Object.keys(database.accounts).length, 1);
  assert.equal(database.accounts.retrypilot.username, "RetryPilot");
});



test("community world reports are authenticated, validated, private, and persistent", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-world-reports-"));
  const authFilePath = join(directory, "accounts.json");
  let service = createMultiplayerServer({ authFilePath });
  let address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  let base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-password-12345" })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const owner = await register("ReportWorldOwner");
  const reporter = await register("ReportWorldPilot");
  const project = { name: "Reportable Garden", description: "A public test scene", genre: "Adventure", objects: [] };
  const publish = await fetch(base + "/api/worlds", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ project })
  });
  assert.equal(publish.status, 201);
  const world = (await publish.json()).world;

  const unauthenticated = await fetch(base + "/api/worlds/" + world.id + "/report", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ reason: "inappropriate", note: "" })
  });
  assert.equal(unauthenticated.status, 401);

  const ownerReport = await fetch(base + "/api/worlds/" + world.id + "/report", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ reason: "inappropriate", note: "" })
  });
  assert.equal(ownerReport.status, 403);
  assert.equal((await ownerReport.json()).error, "world_owner_cannot_report");

  const invalidReason = await fetch(base + "/api/worlds/" + world.id + "/report", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + reporter.token },
    body: JSON.stringify({ reason: "not-a-reason", note: "" })
  });
  assert.equal(invalidReason.status, 400);
  assert.equal((await invalidReason.json()).error, "invalid_world_report_reason");

  const oversizedNote = await fetch(base + "/api/worlds/" + world.id + "/report", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + reporter.token },
    body: JSON.stringify({ reason: "broken", note: "x".repeat(241) })
  });
  assert.equal(oversizedNote.status, 400);
  assert.equal((await oversizedNote.json()).error, "invalid_world_report_note");

  const submitted = await fetch(base + "/api/worlds/" + world.id + "/report", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + reporter.token },
    body: JSON.stringify({ reason: "misleading", note: "Please review\u0000 this world" })
  });
  assert.equal(submitted.status, 201);
  const receipt = (await submitted.json()).report;
  assert.equal(receipt.worldId, world.id);
  assert.equal(receipt.worldName, "Reportable Garden");
  assert.equal(receipt.status, "received");
  assert.equal(typeof receipt.id, "string");

  const duplicate = await fetch(base + "/api/worlds/" + world.id + "/report", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + reporter.token },
    body: JSON.stringify({ reason: "other", note: "Second attempt" })
  });
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).error, "world_already_reported");

  let database = JSON.parse(await readFile(authFilePath, "utf8"));
  assert.equal(database.worldReports.length, 1);
  assert.equal(database.worldReports[0].note, "Please review this world");
  assert.equal(typeof database.worldReports[0].reporterId, "string");
  assert.equal(database.worldReports[0].reason, "misleading");

  await service.close();
  service = createMultiplayerServer({ authFilePath });
  address = await service.listen();
  base = "http://127.0.0.1:" + address.port;

  const reporterLogin = await fetch(base + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "ReportWorldPilot", password: "a-long-password-12345" })
  });
  assert.equal(reporterLogin.status, 200);
  const reporterAfterRestart = await reporterLogin.json();
  const duplicateAfterRestart = await fetch(base + "/api/worlds/" + world.id + "/report", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + reporterAfterRestart.token },
    body: JSON.stringify({ reason: "broken", note: "Already sent" })
  });
  assert.equal(duplicateAfterRestart.status, 409);

  const ownerLogin = await fetch(base + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "ReportWorldOwner", password: "a-long-password-12345" })
  });
  assert.equal(ownerLogin.status, 200);
  const ownerAfterRestart = await ownerLogin.json();
  const unpublish = await fetch(base + "/api/worlds", {
    method: "DELETE", headers: { "content-type": "application/json", authorization: "Bearer " + ownerAfterRestart.token },
    body: JSON.stringify({ id: world.id })
  });
  assert.equal(unpublish.status, 200);
  database = JSON.parse(await readFile(authFilePath, "utf8"));
  assert.equal(database.worldReports.length, 0);
});

 

test("community moderation is allowlisted, reviews reports, and hides or restores public worlds", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-moderation-"));
  const authFilePath = join(directory, "accounts.json");
  const service = createMultiplayerServer({ authFilePath, adminUsernames: "WorldMod", moderatorUsernames: "WorldMod" });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-password-12345" })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const owner = await register("ModerationOwner");
  const reporter = await register("ModerationReporter");
  const moderator = await register("WorldMod");
  const publish = await fetch(base + "/api/worlds", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ project: { name: "Review Garden", description: "A moderation test world", genre: "Adventure", objects: [] } })
  });
  assert.equal(publish.status, 201);
  const world = (await publish.json()).world;
  const submitted = await fetch(base + "/api/worlds/" + world.id + "/report", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + reporter.token },
    body: JSON.stringify({ reason: "misleading", note: "Please review this public description." })
  });
  assert.equal(submitted.status, 201);
  const reportId = (await submitted.json()).report.id;

  const anonymous = await fetch(base + "/api/moderation/reports");
  assert.equal(anonymous.status, 401);
  const reporterAccess = await fetch(base + "/api/moderation/reports", {
    headers: { authorization: "Bearer " + reporter.token }
  });
  assert.equal(reporterAccess.status, 403);
  assert.equal((await reporterAccess.json()).error, "moderator_required");

  const listed = await fetch(base + "/api/moderation/reports", {
    headers: { authorization: "Bearer " + moderator.token }
  });
  assert.equal(listed.status, 200);
  const reports = (await listed.json()).reports;
  assert.equal(reports.length, 1);
  assert.equal(reports[0].id, reportId);
  assert.equal(reports[0].worldName, "Review Garden");
  assert.equal(reports[0].reporterName, "ModerationReporter");
  assert.equal(reports[0].status, "open");
  assert.equal(reports[0].worldHidden, false);

  const invalidAction = await fetch(base + "/api/moderation/reports", {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + moderator.token },
    body: JSON.stringify({ reportId, action: "delete-account" })
  });
  assert.equal(invalidAction.status, 400);
  assert.equal((await invalidAction.json()).error, "invalid_moderation_action");

  const dismissed = await fetch(base + "/api/moderation/reports", {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + moderator.token },
    body: JSON.stringify({ reportId, action: "dismiss" })
  });
  assert.equal(dismissed.status, 200);
  assert.equal((await dismissed.json()).report.status, "dismissed");

  const reopened = await fetch(base + "/api/moderation/reports", {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + moderator.token },
    body: JSON.stringify({ reportId, action: "reopen" })
  });
  assert.equal(reopened.status, 200);
  assert.equal((await reopened.json()).report.status, "open");

  const hidden = await fetch(base + "/api/moderation/reports", {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + moderator.token },
    body: JSON.stringify({ reportId, action: "hide_world" })
  });
  assert.equal(hidden.status, 200);
  assert.equal((await hidden.json()).report.worldHidden, true);
  const catalogWhileHidden = await fetch(base + "/api/worlds");
  assert.equal((await catalogWhileHidden.json()).worlds.some((item) => item.id === world.id), false);
  const hiddenDetail = await fetch(base + "/api/worlds/" + world.id);
  assert.equal(hiddenDetail.status, 404);

  const restored = await fetch(base + "/api/moderation/reports", {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + moderator.token },
    body: JSON.stringify({ reportId, action: "restore_world" })
  });
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).report.worldHidden, false);
  const catalogAfterRestore = await fetch(base + "/api/worlds");
  assert.equal((await catalogAfterRestore.json()).worlds.some((item) => item.id === world.id), true);

  const database = JSON.parse(await readFile(authFilePath, "utf8"));
  assert.equal(database.worldReports[0].status, "actioned");
  assert.equal(database.worldReports[0].action, "restore_world");
  assert.equal(database.publishedWorlds[0].hiddenAt, undefined);
  assert.equal(database.worldReports[0].reviewedBy, "WorldMod");
  assert.equal(database.adminAuditLog.length, 4);
  assert.deepEqual(database.adminAuditLog.map((entry) => entry.action), ["dismiss", "reopen", "hide_world", "restore_world"]);
  assert.ok(database.adminAuditLog.every((entry) => entry.category === "community" && entry.actor === "WorldMod"));
  assert.ok(database.adminAuditLog.every((entry) => entry.reportId === reportId && entry.worldId === world.id));
  const audit = await fetch(base + "/api/admin/audit", {
    headers: { authorization: "Bearer " + moderator.token }
  });
  assert.equal(audit.status, 200);
  const auditEntries = (await audit.json()).entries;
  assert.equal(auditEntries.length, 4);
  assert.ok(auditEntries.every((entry) => entry.category === "community"));
  assert.equal(auditEntries[0].action, "restore_world");
  assert.equal(auditEntries[0].target, "Review Garden");
});


test("HTTP API rejects JSON primitives and arrays as malformed request bodies", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  for (const body of ["null", "[]", "42", '"hello"']) {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body
    });
    assert.equal(response.status, 400, `body ${body}`);
    assert.deepEqual(await response.json(), { error: "invalid_json" });
  }
});

 
test("Sky Racers rejects impossible progress jumps and lap rollback", async (t) => {
  let currentTime = 1000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const first = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  const second = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => { first.close(); second.close(); });
  const joinedA = waitForMessage(first, (m) => m.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "race-sanity-w2", name: "Pilot A" }));
  await joinedA;
  const joinedB = waitForMessage(second, (m) => m.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "race-sanity-w2", name: "Pilot B" }));
  await joinedB;

  const initial = waitForMessage(second, (m) => m.type === "race-state");
  first.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));
  assert.equal((await initial).racer.progress, 0);
  currentTime = 3000;
  const plausible = waitForMessage(second, (m) => m.type === "race-state");
  first.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0.15, 1.1), progress: 0.15, lane: 1.1, speed: 20, laps: 0 }));
  assert.equal((await plausible).racer.progress, 0.15);

  const jumpRejected = waitForMessage(first, (m) => m.type === "error" && m.code === "race_state_rejected");
  first.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0.8, 0), progress: 0.8, lane: 0, speed: 20, laps: 0 }));
  assert.equal((await jumpRejected).code, "race_state_rejected");
  assert.equal(service.rooms.get("race-sanity-w2").racers.get([...service.rooms.get("race-sanity-w2").keys()][0]).progress, 0.15);

  const rollbackRejected = waitForMessage(first, (m) => m.type === "error" && m.code === "race_state_rejected");
  first.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0.1, 0), progress: 0.1, lane: 0, speed: 20, laps: 0 }));
  assert.equal((await rollbackRejected).code, "race_state_rejected");
});


test("joining a full room does not remove the player from their current room", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const sockets = await Promise.all(Array.from({ length: 17 }, () => connect(url)));
  t.after(() => sockets.forEach((socket) => socket.close()));

  for (let index = 0; index < 16; index += 1) {
    const joined = waitForMessage(sockets[index], (message) => message.type === "joined");
    sockets[index].send(JSON.stringify({ type: "join", room: "full-destination", name: "Guest " + index }));
    await joined;
  }

  const sourceJoined = waitForMessage(sockets[16], (message) => message.type === "joined");
  sockets[16].send(JSON.stringify({ type: "join", room: "source-room", name: "Moving Guest" }));
  const sourceWelcome = await sourceJoined;

  const rejected = waitForMessage(sockets[16], (message) => message.type === "error" && message.code === "room_full");
  sockets[16].send(JSON.stringify({ type: "join", room: "full-destination", name: "Moving Guest" }));
  assert.equal((await rejected).code, "room_full");
  const sourceClient = [...service.clients].find((client) => client.id === sourceWelcome.selfId);
  assert.ok(sourceClient);
  assert.equal(sourceClient.room, "source-room");
  assert.equal(service.rooms.get("source-room").get(sourceClient.id), sourceClient);
  assert.equal(service.rooms.get("full-destination").size, 16);
});

test("reconnecting to a live room restores its Build Lab snapshot", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  const second = await connect(url);
  t.after(() => { first.close(); second.close(); });

  const firstJoin = waitForMessage(first, (message) => message.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "reconnect-state-w7", name: "Returning Builder" }));
  await firstJoin;
  const secondJoin = waitForMessage(second, (message) => message.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "reconnect-state-w7", name: "Room Mate" }));
  await secondJoin;

  const block = { id: "block_00000009", x: 1, y: 0.45, z: -2, shape: 1, colour: 4 };
  const blockUpdate = waitForMessage(second, (message) => message.type === "build-block-placed");
  first.send(JSON.stringify({ type: "build", action: "place", block }));
  await blockUpdate;

  const left = waitForMessage(second, (message) => message.type === "player-left");
  first.close();
  await left;

  const returning = await connect(url);
  t.after(() => returning.close());
  const restored = waitForMessage(returning, (message) => message.type === "joined");
  returning.send(JSON.stringify({ type: "join", room: "reconnect-state-w7", name: "Returning Builder" }));
  const welcome = await restored;
  assert.deepEqual(welcome.buildBlocks, [block]);
  assert.equal(welcome.players.length, 1);
});

test("Build Lab blocks survive a server restart", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-state-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  let service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  let address = await service.listen();
  let socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "restart-room-w7", name: "Builder" }));
  await joined;

  const block = { id: "block_restart1", x: 3, y: 0.45, z: -5, shape: 2, colour: 1 };
  const placed = waitForMessage(socket, (message) => message.type === "build-block-placed");
  socket.send(JSON.stringify({ type: "build", action: "place", block }));
  await placed;
  const persistedFile = await stat(roomDataFilePath);
  assert.equal(persistedFile.isFile(), true);
  if (process.platform !== "win32") assert.equal(persistedFile.mode & 0o777, 0o600);
  socket.close();
  await service.close();

  service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const restored = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "restart-room-w7", name: "Builder" }));
  const welcome = await restored;
  assert.deepEqual(welcome.buildBlocks, [block]);
});


test("removing a Build Lab block remains removed after a server restart", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-remove-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  let service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  let address = await service.listen();
  let socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "remove-room-w7", name: "Builder" }));
  await joined;

  const block = { id: "block_remove01", x: 2, y: 0.45, z: 4, shape: 0, colour: 2 };
  const placed = waitForMessage(socket, (message) => message.type === "build-block-placed");
  socket.send(JSON.stringify({ type: "build", action: "place", block }));
  await placed;

  const removed = waitForMessage(socket, (message) => message.type === "build-block-removed");
  socket.send(JSON.stringify({ type: "build", action: "remove", id: block.id }));
  await removed;
  socket.close();
  await service.close();

  service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const restored = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "remove-room-w7", name: "Builder" }));
  const welcome = await restored;
  assert.deepEqual(welcome.buildBlocks, []);
});

test("room-state storage rejects files above its configured size limit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-oversize-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const oversized = " ".repeat(8 * 1024 * 1024 + 1);
  await writeFile(roomDataFilePath, oversized, "utf8");
  const service = createMultiplayerServer({ roomDataFilePath, authFilePath: join(directory, "accounts.json") });
  await assert.rejects(service.listen(), /exceeds the size limit/);
  assert.equal((await readFile(roomDataFilePath, "utf8")).length, oversized.length);
  await rm(directory, { recursive: true, force: true });
});

test("room-state writes reject oversized snapshots without replacing the last valid save", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-write-limit-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  const objectives = Array.from({ length: 4 }, (_, index) => "objective:" + String(index) + "a".repeat(52));
  const initial = JSON.stringify({ version: 1, rooms: { "bounded-room": { objectives, buildBlocks: [] } } });
  assert.ok(Buffer.byteLength(initial, "utf8") < 345);
  await writeFile(roomDataFilePath, initial, "utf8");

  const service = createMultiplayerServer({ roomDataFilePath, authFilePath, maxRoomStateFileBytes: 345 });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "bounded-room", name: "Size Tester" }));
  await joined;

  const rejected = waitForMessage(socket, (message) => message.type === "error" && message.code === "room_state_save_failed");
  socket.send(JSON.stringify({ type: "objective", action: "collect", key: "objective:overflow" }));
  await rejected;

  assert.deepEqual([...service.rooms.get("bounded-room").objectives], objectives);
  assert.equal(await readFile(roomDataFilePath, "utf8"), initial);
});


test("failed Build Lab block removal restores the live block and saved snapshot", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-remove-rollback-w7-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  const service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "remove-rollback-w7", name: "Builder" }));
  await joined;

  const block = { id: "block_rollback01", x: 1, y: 0.45, z: -2, shape: 1, colour: 4 };
  const placed = waitForMessage(socket, (message) => message.type === "build-block-placed");
  socket.send(JSON.stringify({ type: "build", action: "place", block }));
  await placed;
  const validSnapshot = await readFile(roomDataFilePath, "utf8");

  await rm(roomDataFilePath);
  await mkdir(roomDataFilePath);
  const rejected = waitForMessage(socket, (message) => message.type === "error" && message.code === "room_state_save_failed");
  socket.send(JSON.stringify({ type: "build", action: "remove", id: block.id }));
  await rejected;

  assert.deepEqual([...service.rooms.get("remove-rollback-w7").buildBlocks.values()], [block]);
  assert.deepEqual(JSON.parse(validSnapshot).rooms["remove-rollback-w7"].buildBlocks, [block]);

  await rm(roomDataFilePath, { recursive: true, force: true });
  const secondBlock = { id: "block_rollback02", x: -3, y: 0.45, z: 5, shape: 0, colour: 2 };
  const savedAgain = waitForMessage(socket, (message) => message.type === "build-block-placed" && message.block.id === secondBlock.id);
  socket.send(JSON.stringify({ type: "build", action: "place", block: secondBlock }));
  await savedAgain;
  const persisted = JSON.parse(await readFile(roomDataFilePath, "utf8"));
  assert.deepEqual(persisted.rooms["remove-rollback-w7"].buildBlocks, [block, secondBlock]);
});

test("room-state write queue recovers after a transient filesystem failure", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-write-recovery-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  const service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "write-recovery", name: "Recovery Tester" }));
  await joined;

  const firstSaved = waitForMessage(socket, (message) => message.type === "objective-collected");
  socket.send(JSON.stringify({ type: "objective", action: "collect", key: "objective:first" }));
  await firstSaved;
  const validSnapshot = await readFile(roomDataFilePath, "utf8");

  await rm(roomDataFilePath);
  await mkdir(roomDataFilePath);
  const failedSave = waitForMessage(socket, (message) => message.type === "error" && message.code === "room_state_save_failed");
  socket.send(JSON.stringify({ type: "objective", action: "collect", key: "objective:blocked" }));
  await failedSave;
  assert.deepEqual([...service.rooms.get("write-recovery").objectives], ["objective:first"]);

  await rm(roomDataFilePath, { recursive: true, force: true });
  const recoveredSave = waitForMessage(socket, (message) => message.type === "objective-collected");
  socket.send(JSON.stringify({ type: "objective", action: "collect", key: "objective:after-recovery" }));
  await recoveredSave;

  const persisted = JSON.parse(await readFile(roomDataFilePath, "utf8"));
  assert.deepEqual(persisted.rooms["write-recovery"].objectives, ["objective:first", "objective:after-recovery"]);
  assert.equal(persisted.rooms["write-recovery"].objectives.includes("objective:blocked"), false);
  assert.match(validSnapshot, /objective:first/);
});

test("room-state storage rejects more than 500 saved room entries", async () => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-count-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const rooms = Object.fromEntries(Array.from({ length: 501 }, (_, index) => [`room-${String(index).padStart(3, "0")}`, { objectives: [], buildBlocks: [] }]));
  await writeFile(roomDataFilePath, JSON.stringify({ version: 1, rooms }), "utf8");
  const service = createMultiplayerServer({ roomDataFilePath, authFilePath: join(directory, "accounts.json") });
  await assert.rejects(service.listen(), /exceeds the room limit/);
  await rm(directory, { recursive: true, force: true });
});

test("room-state storage rejects a directory at the configured file path", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-directory-path-"));
  const roomDataFilePath = join(directory, "rooms.json");
  await mkdir(roomDataFilePath);
  const service = createMultiplayerServer({
    roomDataFilePath,
    authFilePath: join(directory, "accounts.json")
  });
  await assert.rejects(service.listen(), /Invalid QUANTA room-state file type/);
  assert.equal((await stat(roomDataFilePath)).isDirectory(), true);
  await rm(directory, { recursive: true, force: true });
  t.after(() => service.close());
});

test("corrupt room-state files fail startup instead of silently overwriting saved data", async () => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-corrupt-"));
  const roomDataFilePath = join(directory, "rooms.json");
  await writeFile(roomDataFilePath, "{ definitely-not-json", "utf8");
  const service = createMultiplayerServer({ roomDataFilePath, authFilePath: join(directory, "accounts.json") });
  await assert.rejects(service.listen(), SyntaxError);
  assert.equal(await readFile(roomDataFilePath, "utf8"), "{ definitely-not-json");
  await rm(directory, { recursive: true, force: true });
});


test("simultaneous room updates are serialized and both survive restart", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-concurrent-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  let service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  let address = await service.listen();
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  const second = await connect(url);
  const firstJoin = waitForMessage(first, (message) => message.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "parallel-room", name: "Builder One" }));
  await firstJoin;
  const secondJoin = waitForMessage(second, (message) => message.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "parallel-room", name: "Builder Two" }));
  await secondJoin;

  const keyOne = "world0:crystal:parallel1";
  const keyTwo = "world0:crystal:parallel2";
  const firstUpdate = waitForMessage(first, (message) => message.type === "objective-collected" && message.key === keyTwo);
  const secondUpdate = waitForMessage(second, (message) => message.type === "objective-collected" && message.key === keyOne);
  first.send(JSON.stringify({ type: "objective", action: "collect", key: keyOne }));
  second.send(JSON.stringify({ type: "objective", action: "collect", key: keyTwo }));
  await Promise.all([firstUpdate, secondUpdate]);
  first.close();
  second.close();
  await service.close();

  service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const returning = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => returning.close());
  const restored = waitForMessage(returning, (message) => message.type === "joined");
  returning.send(JSON.stringify({ type: "join", room: "parallel-room", name: "Returning Builder" }));
  const welcome = await restored;
  assert.deepEqual(new Set(welcome.objectives), new Set([keyOne, keyTwo]));
});

test("concurrent Build Lab edits to the same block keep runtime and persisted state aligned", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-build-conflict-w7-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  let service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  let address = await service.listen();
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  const second = await connect(url);
  t.after(async () => {
    first.close();
    second.close();
    await service.close();
    await rm(directory, { recursive: true, force: true });
  });
  const joinFirst = waitForMessage(first, (message) => message.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "build-conflict-w7", name: "Builder A" }));
  await joinFirst;
  const joinSecond = waitForMessage(second, (message) => message.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "build-conflict-w7", name: "Builder B" }));
  await joinSecond;

  const blockA = { id: "block_shared01", x: 2, y: 0.45, z: 3, shape: 0, colour: 1 };
  const blockB = { ...blockA, x: 8, z: -4, colour: 4 };
  const firstSawBoth = Promise.all([
    waitForMessage(first, (message) => message.type === "build-block-placed" && message.block?.x === blockA.x),
    waitForMessage(first, (message) => message.type === "build-block-placed" && message.block?.x === blockB.x)
  ]);
  const secondSawBoth = Promise.all([
    waitForMessage(second, (message) => message.type === "build-block-placed" && message.block?.x === blockA.x),
    waitForMessage(second, (message) => message.type === "build-block-placed" && message.block?.x === blockB.x)
  ]);
  first.send(JSON.stringify({ type: "build", action: "place", block: blockA }));
  second.send(JSON.stringify({ type: "build", action: "place", block: blockB }));
  await Promise.all([firstSawBoth, secondSawBoth]);

  const runtimeBlock = service.rooms.get("build-conflict-w7").buildBlocks.get(blockA.id);
  assert.ok(runtimeBlock);
  const persisted = JSON.parse(await readFile(roomDataFilePath, "utf8"));
  assert.deepEqual(persisted.rooms["build-conflict-w7"].buildBlocks, [runtimeBlock]);

  first.close();
  second.close();
  await service.close();
  service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  address = await service.listen();
  const returning = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => returning.close());
  const restored = waitForMessage(returning, (message) => message.type === "joined");
  returning.send(JSON.stringify({ type: "join", room: "build-conflict-w7", name: "Returning Builder" }));
  const welcome = await restored;
  assert.deepEqual(welcome.buildBlocks, [runtimeBlock]);
});

test("last-player disconnect preserves saved Build Lab state for a later reconnect", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-reconnect-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  const service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  const address = await service.listen();
  t.after(async () => {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  });
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  const firstJoin = waitForMessage(first, (message) => message.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "reconnect-room-w7", name: "First Builder" }));
  await firstJoin;

  const block = { id: "block_reconnect1", x: -4, y: 0.45, z: 6, shape: 1, colour: 3 };
  const blockSaved = waitForMessage(first, (message) => message.type === "build-block-placed" && message.block?.id === block.id);
  first.send(JSON.stringify({ type: "build", action: "place", block }));
  await blockSaved;
  const disconnected = new Promise((resolve) => first.once("close", resolve));
  first.close();
  await disconnected;
  assert.equal(service.rooms.has("reconnect-room-w7"), false);

  const returning = await connect(url);
  t.after(() => returning.close());
  const rejoined = waitForMessage(returning, (message) => message.type === "joined");
  returning.send(JSON.stringify({ type: "join", room: "reconnect-room-w7", name: "Returning Builder" }));
  const welcome = await rejoined;
  assert.deepEqual(welcome.buildBlocks, [block]);
});

test("explicitly leaving a room removes race state and notifies observers", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const racer = await connect(url);
  const observer = await connect(url);
  t.after(() => { racer.close(); observer.close(); });

  const racerJoin = waitForMessage(racer, (message) => message.type === "joined");
  racer.send(JSON.stringify({ type: "join", room: "race-explicit-leave-w2", name: "Racer" }));
  const racerWelcome = await racerJoin;
  const observerJoin = waitForMessage(observer, (message) => message.type === "joined");
  observer.send(JSON.stringify({ type: "join", room: "race-explicit-leave-w2", name: "Observer" }));
  await observerJoin;

  const raceUpdate = waitForMessage(observer, (message) => message.type === "race-state");
  racer.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));
  await raceUpdate;
  assert.equal(service.rooms.get("race-explicit-leave-w2").racers.has(racerWelcome.selfId), true);

  const left = waitForMessage(observer, (message) => message.type === "player-left" && message.id === racerWelcome.selfId);
  const acknowledgement = waitForMessage(racer, (message) => message.type === "left");
  racer.send(JSON.stringify({ type: "leave" }));
  await Promise.all([left, acknowledgement]);
  assert.equal(service.rooms.get("race-explicit-leave-w2").racers.has(racerWelcome.selfId), false);
});



test("simultaneous player disconnects preserve remaining room members and clear race state", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  const second = await connect(url);
  const observer = await connect(url);
  t.after(() => { first.close(); second.close(); observer.close(); });

  const firstJoin = waitForMessage(first, (message) => message.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "parallel-disconnects", name: "Racer One" }));
  const firstWelcome = await firstJoin;

  const secondJoin = waitForMessage(second, (message) => message.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "parallel-disconnects", name: "Racer Two" }));
  const secondWelcome = await secondJoin;

  const observerJoin = waitForMessage(observer, (message) => message.type === "joined");
  observer.send(JSON.stringify({ type: "join", room: "parallel-disconnects", name: "Observer" }));
  const observerWelcome = await observerJoin;
  const room = service.rooms.get("parallel-disconnects");
  assert.equal(room.size, 3);

  const firstRace = waitForMessage(observer, (message) => message.type === "race-state" && message.racer.id === firstWelcome.selfId);
  const secondRace = waitForMessage(observer, (message) => message.type === "race-state" && message.racer.id === secondWelcome.selfId);
  const packet = {
    type: "race",
    position: getRaceTrackPosition(0, 0),
    progress: 0,
    lane: 0,
    speed: 0,
    laps: 0
  };
  first.send(JSON.stringify(packet));
  second.send(JSON.stringify(packet));
  await Promise.all([firstRace, secondRace]);
  assert.equal(room.racers.size, 2);

  const firstLeft = waitForMessage(observer, (message) => message.type === "player-left" && message.id === firstWelcome.selfId);
  const secondLeft = waitForMessage(observer, (message) => message.type === "player-left" && message.id === secondWelcome.selfId);
  first.terminate();
  second.terminate();
  await Promise.all([firstLeft, secondLeft]);

  const cleanupDeadline = Date.now() + 1000;
  while (service.clients.size !== 1 && Date.now() < cleanupDeadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(service.clients.size, 1);
  assert.equal(room.size, 1);
  assert.equal(room.has(observerWelcome.selfId), true);
  assert.equal(room.racers.size, 0);
  assert.equal([...service.clients][0].id, observerWelcome.selfId);
});

test("the final disconnected player removes the empty room before a clean rejoin", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const roomName = "final-player-cleanup";
  const first = await connect(url);
  t.after(() => first.close());

  const firstJoin = waitForMessage(first, (message) => message.type === "joined");
  first.send(JSON.stringify({ type: "join", room: roomName, name: "Solo Racer" }));
  const firstWelcome = await firstJoin;
  assert.equal(service.rooms.get(roomName).size, 1);

  first.send(JSON.stringify({
    type: "race",
    position: getRaceTrackPosition(0, 0),
    progress: 0,
    lane: 0,
    speed: 0,
    laps: 0
  }));
  const raceDeadline = Date.now() + 1000;
  while (!service.rooms.get(roomName)?.racers.has(firstWelcome.selfId) && Date.now() < raceDeadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(service.rooms.get(roomName).racers.has(firstWelcome.selfId), true);

  first.terminate();
  const cleanupDeadline = Date.now() + 1000;
  while (service.clients.size !== 0 && Date.now() < cleanupDeadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(service.clients.size, 0);
  assert.equal(service.rooms.has(roomName), false);

  const returning = await connect(url);
  t.after(() => returning.close());
  const returningJoin = waitForMessage(returning, (message) => message.type === "joined");
  returning.send(JSON.stringify({ type: "join", room: roomName, name: "Returning Racer" }));
  const welcome = await returningJoin;
  assert.deepEqual(welcome.players, []);
  assert.deepEqual(welcome.objectives, []);
  assert.deepEqual(welcome.buildBlocks, []);
  assert.deepEqual(welcome.racePlayers, []);
  assert.equal(service.rooms.get(roomName).size, 1);
});

test("abrupt transport loss cleans multiplayer membership before reconnect", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const racer = await connect(url);
  const observer = await connect(url);
  t.after(() => { racer.close(); observer.close(); });

  const racerJoin = waitForMessage(racer, (message) => message.type === "joined");
  racer.send(JSON.stringify({ type: "join", room: "abrupt-reconnect", name: "Racer" }));
  const racerWelcome = await racerJoin;
  const observerJoin = waitForMessage(observer, (message) => message.type === "joined");
  observer.send(JSON.stringify({ type: "join", room: "abrupt-reconnect", name: "Observer" }));
  await observerJoin;

  const raceState = waitForMessage(observer, (message) => message.type === "race-state");
  racer.send(JSON.stringify({
    type: "race",
    position: getRaceTrackPosition(0, 0),
    progress: 0,
    lane: 0,
    speed: 0,
    laps: 0
  }));
  await raceState;

  const left = waitForMessage(observer, (message) => message.type === "player-left" && message.id === racerWelcome.selfId);
  racer.terminate();
  await left;

  const cleanupDeadline = Date.now() + 1000;
  while (service.clients.size !== 1 && Date.now() < cleanupDeadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(service.clients.size, 1);
  assert.equal(service.rooms.get("abrupt-reconnect").size, 1);
  assert.equal(service.rooms.get("abrupt-reconnect").racers.has(racerWelcome.selfId), false);

  const reconnect = await connect(url);
  t.after(() => reconnect.close());
  const observerSeesReconnect = waitForMessage(observer, (message) => message.type === "player-joined" && message.player.name === "Racer");
  const reconnectJoin = waitForMessage(reconnect, (message) => message.type === "joined");
  reconnect.send(JSON.stringify({ type: "join", room: "abrupt-reconnect", name: "Racer" }));
  const reconnectWelcome = await reconnectJoin;
  await observerSeesReconnect;

  assert.notEqual(reconnectWelcome.selfId, racerWelcome.selfId);
  assert.deepEqual(reconnectWelcome.racePlayers, []);
  assert.equal(service.rooms.get("abrupt-reconnect").size, 2);
});

test("disconnecting a racer removes it from live and late-join room state", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const racer = await connect(url);
  const observer = await connect(url);
  t.after(() => { racer.close(); observer.close(); });
  const racerJoin = waitForMessage(racer, (message) => message.type === "joined");
  racer.send(JSON.stringify({ type: "join", room: "race-lifecycle-w2", name: "Racer" }));
  const racerWelcome = await racerJoin;
  const observerJoin = waitForMessage(observer, (message) => message.type === "joined");
  observer.send(JSON.stringify({ type: "join", room: "race-lifecycle-w2", name: "Observer" }));
  await observerJoin;

  const raceUpdate = waitForMessage(observer, (message) => message.type === "race-state");
  racer.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));
  await raceUpdate;

  const left = waitForMessage(observer, (message) => message.type === "player-left" && message.id === racerWelcome.selfId);
  racer.close();
  await left;
  assert.equal(service.rooms.get("race-lifecycle-w2").racers.has(racerWelcome.selfId), false);

  const late = await connect(url);
  t.after(() => late.close());
  const lateJoin = waitForMessage(late, (message) => message.type === "joined");
  late.send(JSON.stringify({ type: "join", room: "race-lifecycle-w2", name: "Late Observer" }));
  assert.deepEqual((await lateJoin).racePlayers, []);
});


test("Sky Racers limits excessive state updates without changing the last accepted state", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect("ws://127.0.0.1:" + address.port + "/multiplayer");
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "race-rate-limit-w2", name: "Racer" }));
  await joined;

  const packet = { type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 };
  for (let index = 0; index < 30; index += 1) socket.send(JSON.stringify(packet));
  const limited = waitForMessage(socket, (message) => message.type === "error" && message.code === "race_rate_limited");
  socket.send(JSON.stringify(packet));
  await limited;

  const racer = [...service.rooms.get("race-rate-limit-w2").racers.values()][0];
  assert.equal(racer.speed, 0);
  assert.equal(racer.laps, 0);
});


test("friend requests are capped at 100 pending requests per account", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friend-pending-cap-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const seed = createAuthStore({ filePath });
  await seed.register("PendingCapSender", "a-long-password-12345");
  await seed.register("PendingCapTarget", "a-long-password-12345");
  const database = JSON.parse(await readFile(filePath, "utf8"));
  const senderId = database.accounts.pendingcapsender.id;
  database.friendRequests = Array.from({ length: 100 }, (_, index) => ({
    id: "pending-cap-" + index,
    fromId: "other-account-" + index,
    toId: senderId,
    createdAt: new Date().toISOString()
  }));
  await writeFile(filePath, JSON.stringify(database), "utf8");

  const store = createAuthStore({ filePath });
  const sender = await store.login("PendingCapSender", "a-long-password-12345");
  await assert.rejects(
    store.requestFriend(sender.token, "PendingCapTarget"),
    (error) => error.code === "friend_request_limit" && error.status === 429
  );
  assert.equal(JSON.parse(await readFile(filePath, "utf8")).friendRequests.length, 100);
});

test("full friend lists block new requests and preserve pending requests when acceptance is blocked", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friend-list-cap-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const seed = createAuthStore({ filePath });
  await seed.register("FullListSender", "a-long-password-12345");
  await seed.register("FullListTarget", "a-long-password-12345");
  const database = JSON.parse(await readFile(filePath, "utf8"));
  const senderId = database.accounts.fulllistsender.id;
  const targetId = database.accounts.fulllisttarget.id;
  database.accounts.fulllisttarget.friends = Array.from({ length: 200 }, (_, index) => "existing-friend-" + index);
  const requestId = "friend-list-cap-request";
  database.friendRequests = [{ id: requestId, fromId: senderId, toId: targetId, createdAt: new Date().toISOString() }];
  await writeFile(filePath, JSON.stringify(database), "utf8");

  const store = createAuthStore({ filePath });
  const sender = await store.login("FullListSender", "a-long-password-12345");
  const target = await store.login("FullListTarget", "a-long-password-12345");
  await assert.rejects(
    store.requestFriend(sender.token, "FullListTarget"),
    (error) => error.code === "friend_list_full" && error.status === 409
  );
  await assert.rejects(
    store.respondFriendRequest(target.token, requestId, true),
    (error) => error.code === "friend_list_full" && error.status === 409
  );
  assert.equal((await store.listFriends(target.token)).incoming.length, 1);
});


test("friend requests enforce the global pending-request storage ceiling", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friend-global-cap-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const seed = createAuthStore({ filePath });
  await seed.register("GlobalCapSender", "a-long-password-12345");
  await seed.register("GlobalCapTarget", "a-long-password-12345");
  const database = JSON.parse(await readFile(filePath, "utf8"));
  database.friendRequests = Array.from({ length: 10000 }, (_, index) => ({
    id: "global-cap-" + index,
    fromId: "external-sender-" + index,
    toId: "external-target-" + index,
    createdAt: new Date().toISOString()
  }));
  await writeFile(filePath, JSON.stringify(database), "utf8");

  const store = createAuthStore({ filePath });
  const sender = await store.login("GlobalCapSender", "a-long-password-12345");
  await assert.rejects(
    store.requestFriend(sender.token, "GlobalCapTarget"),
    (error) => error.code === "friend_request_storage_full" && error.status === 503
  );
  assert.equal(JSON.parse(await readFile(filePath, "utf8")).friendRequests.length, 10000);
});

test("removing a friendship revokes accepted private-room access", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friend-room-revoke-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const password = "a-long-password-12345";
  const owner = await store.register("RemovalOwner", password);
  const friend = await store.register("RemovalFriend", password);

  const request = await store.requestFriend(owner.token, "RemovalFriend");
  await store.respondFriendRequest(friend.token, request.id, true);
  const friendRecord = (await store.listFriends(owner.token)).friends.find((item) => item.username === "RemovalFriend");
  const room = "friend-removal-w0";
  const invite = await store.createRoomInvite(owner.token, friendRecord.id, room);
  await store.acceptRoomInvite(friend.token, invite.id);
  assert.deepEqual(await store.authorizeRoomJoin(friend.token, room), { private: true, allowed: true });

  const ownerRecord = (await store.listFriends(friend.token)).friends.find((item) => item.username === "RemovalOwner");
  assert.deepEqual(await store.removeFriend(friend.token, ownerRecord.id), { removed: true });
  assert.deepEqual(await store.authorizeRoomJoin(friend.token, room), { private: true, allowed: false });
  assert.deepEqual(await store.authorizeRoomJoin(owner.token, room), { private: true, allowed: true });
});

test("removing a friend immediately ejects their active private-room session", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-live-friend-revoke-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(() => service.close());
  const base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-password-12345" })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const owner = await register("LiveRemovalOwner");
  const friend = await register("LiveRemovalFriend");
  const api = (path, token, method = "GET", body) => fetch(base + path, {
    method,
    headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const request = await api("/api/friends/request", owner.token, "POST", { username: "LiveRemovalFriend" });
  assert.equal(request.status, 201);
  const requestId = (await request.json()).request.id;
  const accepted = await api("/api/friends/respond", friend.token, "POST", { requestId, accept: true });
  assert.equal(accepted.status, 200);
  const friends = await api("/api/friends", owner.token);
  const friendId = (await friends.json()).friends[0].id;
  const ownerIdForTest = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8")).accounts.liveremovalowner.id;
  const inviteResponse = await api("/api/room-invites", owner.token, "POST", { friendId, room: "live-removal-w0" });
  assert.equal(inviteResponse.status, 201);
  const invite = (await inviteResponse.json()).invite;
  const friendAccepted = await api("/api/room-invites/accept", friend.token, "POST", { inviteId: invite.id });
  assert.equal(friendAccepted.status, 200);

  const url = "ws://127.0.0.1:" + address.port + "/multiplayer";
  const ownerSocket = await connect(url);
  const friendSocket = await connect(url);
  t.after(() => { ownerSocket.close(); friendSocket.close(); });
  const ownerJoined = waitForMessage(ownerSocket, (message) => message.type === "joined");
  ownerSocket.send(JSON.stringify({ type: "join", room: invite.room, token: owner.token, name: "Owner" }));
  await ownerJoined;
  const ownerSeesFriend = waitForMessage(ownerSocket, (message) => message.type === "player-joined");
  const friendJoined = waitForMessage(friendSocket, (message) => message.type === "joined");
  friendSocket.send(JSON.stringify({ type: "join", room: invite.room, token: friend.token, name: "Friend" }));
  const friendWelcome = await friendJoined;
  await ownerSeesFriend;

  const ownerSeesLeave = waitForMessage(ownerSocket, (message) => message.type === "player-left" && message.id === friendWelcome.selfId);
  const revoked = waitForMessage(friendSocket, (message) => message.type === "error" && message.code === "private_room_access_revoked");
  const left = waitForMessage(friendSocket, (message) => message.type === "left");
  const removed = await api("/api/friends", owner.token, "DELETE", { friendId });
  assert.equal(removed.status, 200);
  await Promise.all([ownerSeesLeave, revoked, left]);
  assert.equal(service.rooms.get(invite.room).size, 1);
  assert.equal([...service.clients].find((client) => client.accountId === friendId).room, null);

  const denied = waitForMessage(friendSocket, (message) => message.type === "error" && message.code === "private_room_invite_required");
  friendSocket.send(JSON.stringify({ type: "join", room: invite.room, token: friend.token, name: "Friend" }));
  assert.equal((await denied).code, "private_room_invite_required");
  assert.equal([...service.clients].find((client) => client.accountId === ownerIdForTest).room, invite.room);
});

test("logging out ejects the account socket from its active private room", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-logout-room-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(() => service.close());
  const base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-password-12345" })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const owner = await register("LogoutRoomOwner");
  const friend = await register("LogoutRoomFriend");
  const api = (path, token, method = "GET", body) => fetch(base + path, {
    method,
    headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const request = await api("/api/friends/request", owner.token, "POST", { username: "LogoutRoomFriend" });
  assert.equal(request.status, 201);
  const requestId = (await request.json()).request.id;
  assert.equal((await api("/api/friends/respond", friend.token, "POST", { requestId, accept: true })).status, 200);
  const friends = await api("/api/friends", owner.token);
  const friendId = (await friends.json()).friends[0].id;
  const ownerId = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8")).accounts.logoutroomowner.id;
  const inviteResponse = await api("/api/room-invites", owner.token, "POST", { friendId, room: "logout-room-w0" });
  assert.equal(inviteResponse.status, 201);
  const invite = (await inviteResponse.json()).invite;
  assert.equal((await api("/api/room-invites/accept", friend.token, "POST", { inviteId: invite.id })).status, 200);

  const url = "ws://127.0.0.1:" + address.port + "/multiplayer";
  const ownerSocket = await connect(url);
  const friendSocket = await connect(url);
  t.after(() => { ownerSocket.close(); friendSocket.close(); });
  const ownerJoined = waitForMessage(ownerSocket, (message) => message.type === "joined");
  ownerSocket.send(JSON.stringify({ type: "join", room: invite.room, token: owner.token, name: "Owner" }));
  await ownerJoined;
  const ownerSeesFriend = waitForMessage(ownerSocket, (message) => message.type === "player-joined");
  const friendJoined = waitForMessage(friendSocket, (message) => message.type === "joined");
  friendSocket.send(JSON.stringify({ type: "join", room: invite.room, token: friend.token, name: "Friend" }));
  const friendWelcome = await friendJoined;
  await ownerSeesFriend;

  const ownerSeesLeave = waitForMessage(ownerSocket, (message) => message.type === "player-left" && message.id === friendWelcome.selfId);
  const signedOut = waitForMessage(friendSocket, (message) => message.type === "error" && message.code === "session_signed_out");
  const left = waitForMessage(friendSocket, (message) => message.type === "left");
  const logout = await api("/api/logout", friend.token, "POST", {});
  assert.equal(logout.status, 200);
  await Promise.all([ownerSeesLeave, signedOut, left]);
  const client = [...service.clients].find((item) => item.id === friendWelcome.selfId);
  assert.equal(client.room, null);
  assert.equal(client.sessionToken, null);
  assert.equal(client.accountId, null);

  const denied = waitForMessage(friendSocket, (message) => message.type === "error" && message.code === "account_session_invalid");
  friendSocket.send(JSON.stringify({ type: "join", room: invite.room, token: friend.token, name: "Friend" }));
  assert.equal((await denied).code, "account_session_invalid");
  assert.equal([...service.clients].find((item) => item.accountId === ownerId).room, invite.room);
});

test("revoking an accepted room invitation ejects the connected invitee immediately", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-live-invite-revoke-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(() => service.close());
  const base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-password-12345" })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const owner = await register("InviteRemovalOwner");
  const friend = await register("InviteRemovalFriend");
  const api = (path, token, method = "GET", body) => fetch(base + path, {
    method,
    headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const request = await api("/api/friends/request", owner.token, "POST", { username: "InviteRemovalFriend" });
  assert.equal(request.status, 201);
  const requestId = (await request.json()).request.id;
  assert.equal((await api("/api/friends/respond", friend.token, "POST", { requestId, accept: true })).status, 200);
  const friends = await api("/api/friends", owner.token);
  const friendId = (await friends.json()).friends[0].id;
  const inviteResponse = await api("/api/room-invites", owner.token, "POST", { friendId, room: "invite-removal-w0" });
  assert.equal(inviteResponse.status, 201);
  const invite = (await inviteResponse.json()).invite;
  assert.equal((await api("/api/room-invites/accept", friend.token, "POST", { inviteId: invite.id })).status, 200);

  const url = "ws://127.0.0.1:" + address.port + "/multiplayer";
  const ownerSocket = await connect(url);
  const friendSocket = await connect(url);
  t.after(() => { ownerSocket.close(); friendSocket.close(); });
  const ownerJoined = waitForMessage(ownerSocket, (message) => message.type === "joined");
  ownerSocket.send(JSON.stringify({ type: "join", room: invite.room, token: owner.token, name: "Owner" }));
  await ownerJoined;
  const ownerSeesFriend = waitForMessage(ownerSocket, (message) => message.type === "player-joined");
  const friendJoined = waitForMessage(friendSocket, (message) => message.type === "joined");
  friendSocket.send(JSON.stringify({ type: "join", room: invite.room, token: friend.token, name: "Friend" }));
  const friendWelcome = await friendJoined;
  await ownerSeesFriend;

  const ownerSeesLeave = waitForMessage(ownerSocket, (message) => message.type === "player-left" && message.id === friendWelcome.selfId);
  const revoked = waitForMessage(friendSocket, (message) => message.type === "error" && message.code === "private_room_access_revoked");
  const left = waitForMessage(friendSocket, (message) => message.type === "left");
  const response = await api("/api/room-invites", owner.token, "DELETE", { inviteId: invite.id });
  assert.equal(response.status, 200);
  await Promise.all([ownerSeesLeave, revoked, left]);
  assert.equal(service.rooms.get(invite.room).size, 1);
  const denied = waitForMessage(friendSocket, (message) => message.type === "error" && message.code === "private_room_invite_required");
  friendSocket.send(JSON.stringify({ type: "join", room: invite.room, token: friend.token, name: "Friend" }));
  assert.equal((await denied).code, "private_room_invite_required");
});

test("a WebSocket processes rapid room changes in receive order", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect("ws://127.0.0.1:" + address.port + "/multiplayer");
  t.after(() => socket.close());
  const firstJoin = waitForMessage(socket, (message) => message.type === "joined" && message.room === "ordered-room-one");
  const secondJoin = waitForMessage(socket, (message) => message.type === "joined" && message.room === "ordered-room-two");
  socket.send(JSON.stringify({ type: "join", room: "ordered-room-one", name: "Builder" }));
  socket.send(JSON.stringify({ type: "join", room: "ordered-room-two", name: "Builder" }));
  await firstJoin;
  await secondJoin;
  assert.equal(service.rooms.has("ordered-room-one"), false);
  assert.equal(service.rooms.get("ordered-room-two").size, 1);
  assert.equal([...service.clients][0].room, "ordered-room-two");
});

test("a full destination room does not evict a player from their current room", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const url = "ws://127.0.0.1:" + address.port + "/multiplayer";
  const sockets = await Promise.all(Array.from({ length: 17 }, () => connect(url)));
  t.after(() => sockets.forEach((socket) => socket.close()));

  const sourceJoined = waitForMessage(sockets[0], (message) => message.type === "joined");
  sockets[0].send(JSON.stringify({ type: "join", room: "source-room", name: "Returning Player" }));
  await sourceJoined;

  for (let index = 1; index < sockets.length; index += 1) {
    const joined = waitForMessage(sockets[index], (message) => message.type === "joined");
    sockets[index].send(JSON.stringify({ type: "join", room: "destination-full-room", name: "Guest " + index }));
    await joined;
  }

  const rejected = waitForMessage(sockets[0], (message) => message.type === "error" && message.code === "room_full");
  sockets[0].send(JSON.stringify({ type: "join", room: "destination-full-room", name: "Returning Player" }));
  await rejected;

  assert.equal(service.rooms.get("source-room").size, 1);
  assert.equal(service.rooms.get("destination-full-room").size, 16);
  assert.equal([...service.clients].find((client) => client.socket === sockets[0]).room, "source-room");
});

test("WebSocket payloads above the configured size limit are rejected", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  const closed = once(socket, "close");
  socket.send(JSON.stringify({ type: "join", room: "oversized-payload", name: "x".repeat(4096) }));
  const [code] = await closed;
  assert.equal(code, 1009);
  assert.equal(service.clients.size, 0);
});

test("WebSocket clients are disconnected and cleaned up after exceeding the message rate limit", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  const closed = once(socket, "close");
  for (let index = 0; index < 41; index += 1) {
    socket.send(JSON.stringify({ type: "invalid-test-packet", index }));
  }
  const [code, reason] = await closed;
  assert.equal(code, 1008);
  assert.equal(reason.toString(), "rate limit");
  const cleanupDeadline = Date.now() + 1000;
  while (service.clients.size !== 0 && Date.now() < cleanupDeadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(service.clients.size, 0);
});




test("room-state recovery enforces objective and build-block snapshot limits", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-boundaries-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  const objectives = Array.from({ length: 130 }, (_, index) => "objective:" + String(index).padStart(3, "0"));
  const buildBlocks = Array.from({ length: 50 }, (_, index) => ({
    id: "block_" + String(index).padStart(4, "0"),
    x: index % 30,
    y: 0.45,
    z: -(index % 30),
    shape: index % 3,
    colour: index % 5
  }));
  await writeFile(roomDataFilePath, JSON.stringify({
    version: 1,
    rooms: {
      "boundary-room": { objectives, buildBlocks },
      "array-state": [],
      "null-state": null
    }
  }), "utf8");

  const service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const restored = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "boundary-room", name: "Boundary Tester" }));
  const welcome = await restored;

  assert.deepEqual(welcome.objectives, objectives.slice(0, 128));
  assert.deepEqual(welcome.buildBlocks, buildBlocks.slice(0, 48));
  assert.equal(service.rooms.has("array-state"), false);
  assert.equal(service.rooms.has("null-state"), false);
});

test("room-state recovery filters invalid entries and keeps the latest valid block per id", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-recovery-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  const originalBlock = { id: "block_recover1", x: 1, y: 0.45, z: 2, shape: 0, colour: 1 };
  const latestBlock = { ...originalBlock, x: 7, y: 1.45, colour: 4 };
  await writeFile(roomDataFilePath, JSON.stringify({
    version: 1,
    rooms: {
      "recovery-room": {
        objectives: ["crystal:one", "../invalid", "crystal:one", "crystal:two", 42],
        buildBlocks: [
          originalBlock,
          { ...originalBlock, id: "../invalid" },
          latestBlock,
          { ...originalBlock, x: 999 }
        ]
      },
      "../invalid-room": { objectives: ["crystal:three"], buildBlocks: [] },
      "empty-room": { objectives: ["bad key"], buildBlocks: [{ nope: true }] }
    }
  }), "utf8");

  const service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const restored = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "recovery-room", name: "Returning Builder" }));
  const welcome = await restored;

  assert.deepEqual(welcome.objectives, ["crystal:one", "crystal:two"]);
  assert.deepEqual(welcome.buildBlocks, [latestBlock]);
  assert.equal(service.rooms.has("../invalid-room"), false);
  assert.equal(service.rooms.has("empty-room"), false);
});

test("logging out an authenticated multiplayer session removes its room identity", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-session-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(() => service.close());
  const base = `http://127.0.0.1:${address.port}`;
  const registration = await fetch(base + "/api/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "SessionPilot", password: "a-long-session-password-123" })
  });
  assert.equal(registration.status, 201);
  const { token } = await registration.json();

  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "session-logout", name: "Ignored Guest Name", token }));
  const welcome = await joined;
  const client = [...service.clients].find((entry) => entry.id === welcome.selfId);
  assert.ok(client);
  assert.equal(client.sessionToken, token);
  assert.ok(client.accountId);
  assert.equal(client.name, "SessionPilot");

  const signedOut = waitForMessage(socket, (message) => message.type === "error" && message.code === "session_signed_out");
  const left = waitForMessage(socket, (message) => message.type === "left");
  const logout = await fetch(base + "/api/logout", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body: "{}"
  });
  assert.equal(logout.status, 200);
  await Promise.all([signedOut, left]);

  assert.equal(client.sessionToken, null);
  assert.equal(client.accountId, null);
  assert.equal(client.name, "Explorer");
  assert.equal(client.room, null);
  assert.equal(service.rooms.has("session-logout"), false);

  const rejoined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "session-logout", name: "Fresh Guest" }));
  const guestWelcome = await rejoined;
  assert.equal(guestWelcome.selfId, welcome.selfId);
  assert.equal(client.name, "Fresh Guest");
  assert.equal(client.accountId, null);
  assert.equal(client.sessionToken, null);
});

test("expired account sessions are downgraded and removed from multiplayer rooms", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-session-expiry-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({
    authFilePath: join(directory, "accounts.json"),
    heartbeatIntervalMs: 10,
    sessionTtlMs: 40
  });
  const address = await service.listen();
  t.after(() => service.close());

  const registration = await fetch(`http://127.0.0.1:${address.port}/api/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "ExpiryPilot", password: "a-long-session-password-456" })
  });
  assert.equal(registration.status, 201);
  const { token } = await registration.json();

  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "expiry-room", token }));
  const welcome = await joined;
  const client = [...service.clients].find((entry) => entry.id === welcome.selfId);
  assert.ok(client);
  assert.equal(client.accountId !== null, true);

  const expired = waitForMessage(socket, (message) => message.type === "error" && message.code === "session_expired");
  const left = waitForMessage(socket, (message) => message.type === "left");
  await Promise.all([expired, left]);

  assert.equal(client.sessionToken, null);
  assert.equal(client.accountId, null);
  assert.equal(client.name, "Explorer");
  assert.equal(client.room, null);
  assert.equal(service.rooms.has("expiry-room"), false);

  const guestJoined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "expiry-room", name: "Guest After Expiry" }));
  await guestJoined;
  assert.equal(client.name, "Guest After Expiry");
  assert.equal(client.accountId, null);
  assert.equal(client.sessionToken, null);
});

test("logging out revokes every multiplayer connection using the same account session", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-multi-device-logout-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(() => service.close());
  const base = `http://127.0.0.1:${address.port}`;

  const registration = await fetch(base + "/api/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "MultiDevice", password: "a-long-session-password-789" })
  });
  assert.equal(registration.status, 201);
  const { token } = await registration.json();

  const sockets = await Promise.all([
    connect(`ws://127.0.0.1:${address.port}/multiplayer`),
    connect(`ws://127.0.0.1:${address.port}/multiplayer`)
  ]);
  t.after(() => Promise.all(sockets.map((socket) => socket.close())));

  const joined = sockets.map((socket) => waitForMessage(socket, (message) => message.type === "joined"));
  sockets.forEach((socket, index) => socket.send(JSON.stringify({
    type: "join",
    room: "multi-device-logout-" + index,
    token
  })));
  const welcomes = await Promise.all(joined);
  const clients = welcomes.map((welcome) => [...service.clients].find((client) => client.id === welcome.selfId));
  assert.equal(clients.length, 2);
  assert.ok(clients.every((client) => client?.sessionToken === token && client.accountId));

  const signedOut = sockets.map((socket) => waitForMessage(socket, (message) => message.type === "error" && message.code === "session_signed_out"));
  const left = sockets.map((socket) => waitForMessage(socket, (message) => message.type === "left"));
  const logout = await fetch(base + "/api/logout", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body: "{}"
  });
  assert.equal(logout.status, 200);
  await Promise.all([...signedOut, ...left]);

  for (const client of clients) {
    assert.equal(client.sessionToken, null);
    assert.equal(client.accountId, null);
    assert.equal(client.room, null);
    assert.equal(client.name, "Explorer");
  }
  assert.equal(service.rooms.size, 0);
});

test("expired account tokens cannot write profiles or access private creator drafts", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-expired-api-token-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({
    authFilePath: join(directory, "accounts.json"),
    sessionTtlMs: 2000
  });
  const address = await service.listen();
  t.after(() => service.close());
  const base = `http://127.0.0.1:${address.port}`;
  const credentials = { username: "ExpiredApiPilot", password: "a-long-expired-api-password-123" };
  const registration = await fetch(base + "/api/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(credentials)
  });
  assert.equal(registration.status, 201);
  const { token } = await registration.json();
  const originalProfile = { xp: 12, coins: 4 };
  const saved = await fetch(base + "/api/profile", {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body: JSON.stringify({ profile: originalProfile })
  });
  assert.equal(saved.status, 200);

  await new Promise((resolve) => setTimeout(resolve, 2100));

  const expiredWrite = await fetch(base + "/api/profile", {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body: JSON.stringify({ profile: { xp: 9999, coins: 9999 } })
  });
  assert.equal(expiredWrite.status, 401);
  assert.deepEqual(await expiredWrite.json(), { error: "unauthorized" });

  const expiredDraftRead = await fetch(base + "/api/creator-projects", {
    headers: { authorization: "Bearer " + token }
  });
  assert.equal(expiredDraftRead.status, 401);

  const login = await fetch(base + "/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(credentials)
  });
  assert.equal(login.status, 200);
  const signedIn = await login.json();
  const restored = await fetch(base + "/api/profile", {
    headers: { authorization: "Bearer " + signedIn.token }
  });
  assert.equal(restored.status, 200);
  assert.deepEqual((await restored.json()).profile, originalProfile);
});

test("graceful multiplayer shutdown closes active sockets and releases the listening port", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-graceful-shutdown-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = createMultiplayerServer({
    authFilePath: join(directory, "accounts.json"),
    roomDataFilePath: join(directory, "rooms.json")
  });
  t.after(async () => {
    if (service.httpServer.listening) await service.close();
  });
  const address = await service.listen();
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => {
    if (socket.readyState === WebSocket.OPEN) socket.terminate();
  });
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "shutdown-check" }));
  await joined;
  assert.equal(service.rooms.size, 1);
  assert.equal(service.clients.size, 1);

  const closed = once(socket, "close");
  await service.close();
  await closed;
  assert.equal(service.httpServer.listening, false);
  assert.equal(service.rooms.size, 0);
  assert.equal(service.clients.size, 0);

  const replacement = createMultiplayerServer({
    host: "127.0.0.1",
    port: address.port,
    authFilePath: join(directory, "replacement-accounts.json"),
    roomDataFilePath: join(directory, "replacement-rooms.json")
  });
  t.after(() => replacement.close());
  const replacementAddress = await replacement.listen();
  assert.equal(replacementAddress.port, address.port);
  const health = await fetch(`http://127.0.0.1:${address.port}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), {
    ok: true,
    service: "quanta-multiplayer",
    rooms: 0,
    players: 0
  });
});

test("stale Creator Studio publishes cannot overwrite newer public world revisions", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-world-revision-conflict-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const owner = await store.register("RevisionGuard", "a-long-password-for-revision-guard");
  const original = await store.publishWorld(owner.token, {
    name: "First Draft", description: "Original", genre: "Adventure", objects: []
  });
  assert.equal(original.revision, 1);

  const updated = await store.publishWorld(owner.token, {
    id: original.id,
    revision: original.revision,
    name: "Second Draft",
    description: "Latest saved version",
    genre: "Adventure",
    objects: [{ type: "box", name: "New Cube", x: 0, y: 1, z: 0, scale: 1, rotationY: 0, color: "#67dfff" }]
  });
  assert.equal(updated.revision, 2);

  await assert.rejects(
    store.publishWorld(owner.token, {
      id: original.id,
      revision: original.revision,
      name: "Stale Overwrite",
      description: "This older editor state must not replace revision two",
      genre: "Adventure",
      objects: []
    }),
    (error) => error.code === "world_publish_conflict" && error.status === 409
  );

  const current = await store.getPublishedWorld(original.id);
  assert.equal(current.name, "Second Draft");
  assert.equal(current.revision, 2);
  assert.equal(current.description, "Latest saved version");
  assert.equal(current.objects.length, 1);

  await assert.rejects(
    store.restorePublishedWorldRevision(owner.token, original.id, 1, 1),
    (error) => error.code === "world_publish_conflict" && error.status === 409
  );
  const restored = await store.restorePublishedWorldRevision(owner.token, original.id, 1, 2);
  assert.equal(restored.revision, 3);
  assert.equal(restored.name, "First Draft");

  const history = await store.listPublishedWorldRevisions(owner.token, original.id);
  assert.ok(history.some((revision) => revision.revision === 1));
  assert.ok(history.some((revision) => revision.revision === 2));
  assert.ok(history.some((revision) => revision.revision === 3));
});

test("published-world revision history and restore routes enforce ownership and expected revisions", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-world-revision-api-"));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  const base = "http://127.0.0.1:" + address.port;
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });

  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-password-for-revision-api" })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const owner = await register("RevisionApiOwner");
  const other = await register("RevisionApiOther");
  const publish = async (token, project) => fetch(base + "/api/worlds", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body: JSON.stringify({ project })
  });

  const firstResponse = await publish(owner.token, {
    name: "API Garden", description: "First version", genre: "Adventure", objects: []
  });
  assert.equal(firstResponse.status, 201);
  const first = (await firstResponse.json()).world;
  const secondResponse = await publish(owner.token, {
    id: first.id, revision: first.revision,
    name: "API Garden Updated", description: "Second version", genre: "Adventure", objects: []
  });
  assert.equal(secondResponse.status, 201);
  const second = (await secondResponse.json()).world;

  const revisionsUrl = base + "/api/worlds/" + first.id + "/revisions";
  const unauthenticated = await fetch(revisionsUrl);
  assert.equal(unauthenticated.status, 401);
  const wrongOwner = await fetch(revisionsUrl, { headers: { authorization: "Bearer " + other.token } });
  assert.equal(wrongOwner.status, 404);
  const historyResponse = await fetch(revisionsUrl, { headers: { authorization: "Bearer " + owner.token } });
  assert.equal(historyResponse.status, 200);
  const history = (await historyResponse.json()).revisions;
  assert.ok(history.some((item) => item.revision === 1));
  assert.ok(history.some((item) => item.revision === 2 && item.isCurrent));

  const restoreUrl = base + "/api/worlds/" + first.id + "/restore";
  const staleRestore = await fetch(restoreUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ revision: 1, expectedRevision: 1 })
  });
  assert.equal(staleRestore.status, 409);
  assert.equal((await staleRestore.json()).error, "world_publish_conflict");

  const restoreResponse = await fetch(restoreUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + owner.token },
    body: JSON.stringify({ revision: 1, expectedRevision: second.revision })
  });
  assert.equal(restoreResponse.status, 200);
  const restored = (await restoreResponse.json()).world;
  assert.equal(restored.id, first.id);
  assert.equal(restored.name, "API Garden");
  assert.equal(restored.revision, 3);

  const detailResponse = await fetch(base + "/api/worlds/" + first.id);
  assert.equal(detailResponse.status, 200);
  const detail = (await detailResponse.json()).world;
  assert.equal(detail.name, "API Garden");
  assert.equal(detail.revision, 3);
});

test("queued room mutations observe rollback before applying the next edit", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-rollback-queue-w7-"));
  const roomDataFilePath = join(directory, "rooms.json");
  const authFilePath = join(directory, "accounts.json");
  const service = createMultiplayerServer({ roomDataFilePath, authFilePath });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const first = await connect(url);
  const second = await connect(url);
  t.after(() => { first.close(); second.close(); });
  const firstJoin = waitForMessage(first, (message) => message.type === "joined");
  first.send(JSON.stringify({ type: "join", room: "rollback-queue-w7", name: "First Tester" }));
  await firstJoin;
  const secondJoin = waitForMessage(second, (message) => message.type === "joined");
  second.send(JSON.stringify({ type: "join", room: "rollback-queue-w7", name: "Second Tester" }));
  await secondJoin;

  await mkdir(roomDataFilePath);
  const failed = waitForMessage(first, (message) => message.type === "error" && message.code === "room_state_save_failed");
  const transient = { id: "block_transient1", x: 1, y: 0.45, z: 1, shape: 0, colour: 1 };
  first.send(JSON.stringify({ type: "build", action: "place", block: transient }));
  second.send(JSON.stringify({ type: "build", action: "remove", id: transient.id }));
  await failed;
  await rm(roomDataFilePath, { recursive: true, force: true });

  const stable = { id: "block_stable001", x: -2, y: 0.45, z: 4, shape: 2, colour: 3 };
  const saved = waitForMessage(second, (message) => message.type === "build-block-placed" && message.block?.id === stable.id);
  second.send(JSON.stringify({ type: "build", action: "place", block: stable }));
  await saved;

  assert.deepEqual([...service.rooms.get("rollback-queue-w7").buildBlocks.values()], [stable]);
  const persisted = JSON.parse(await readFile(roomDataFilePath, "utf8"));
  assert.deepEqual(persisted.rooms["rollback-queue-w7"].buildBlocks, [stable]);
});


test("API rejects missing and non-JSON content types before parsing request bodies", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const base = `http://127.0.0.1:${address.port}`;

  const missing = await fetch(base + "/api/login", {
    method: "POST",
    body: JSON.stringify({ username: "Pilot", password: "a-long-test-password-123" })
  });
  assert.equal(missing.status, 415);
  assert.deepEqual(await missing.json(), { error: "unsupported_media_type" });

  const textBody = await fetch(base + "/api/login", {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: JSON.stringify({ username: "Pilot", password: "a-long-test-password-123" })
  });
  assert.equal(textBody.status, 415);
  assert.deepEqual(await textBody.json(), { error: "unsupported_media_type" });

  const jsonBody = await fetch(base + "/api/login", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ username: "Pilot", password: "a-long-test-password-123" })
  });
  assert.equal(jsonBody.status, 400);
  assert.notDeepEqual(await jsonBody.json(), { error: "unsupported_media_type" });
});


test("HTTP server timeouts are bounded and configurable", () => {
  const service = createMultiplayerServer({
    httpHeadersTimeoutMs: 4000,
    httpRequestTimeoutMs: 9000,
    httpKeepAliveTimeoutMs: 2000
  });
  assert.equal(service.httpServer.headersTimeout, 4000);
  assert.equal(service.httpServer.requestTimeout, 9000);
  assert.equal(service.httpServer.keepAliveTimeout, 2000);

  assert.throws(() => createMultiplayerServer({ httpHeadersTimeoutMs: 0 }), {
    name: "RangeError",
    message: "httpHeadersTimeoutMs must be a positive safe integer"
  });
  assert.throws(() => createMultiplayerServer({ httpHeadersTimeoutMs: 10000, httpRequestTimeoutMs: 9000 }), {
    name: "RangeError",
    message: "httpRequestTimeoutMs must be a positive safe integer no smaller than httpHeadersTimeoutMs"
  });
  assert.throws(() => createMultiplayerServer({ httpKeepAliveTimeoutMs: -1 }), {
    name: "RangeError",
    message: "httpKeepAliveTimeoutMs must be a positive safe integer"
  });
});


test("API rejects oversized declared content length before parsing the body", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const response = await fetch(`http://127.0.0.1:${address.port}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "x".repeat(40001)
  });
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "request_too_large" });
});

test("Sky Racers rejects a world-space teleport even when progress is plausible", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());

  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "race-position-guard-w2", name: "Pilot" }));
  await joined;
  socket.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));

  const rejected = waitForMessage(socket, (message) => message.type === "error");
  socket.send(JSON.stringify({ type: "race", position: { x: 100, y: 0, z: 0, yaw: 0 }, progress: 0.001, lane: 0, speed: 0, laps: 0 }));
  assert.equal((await rejected).code, "race_state_rejected");
  const racer = [...service.clients][0];
  const saved = service.rooms.get("race-position-guard-w2").racers.get(racer.id);
  assert.deepEqual(saved.position, getRaceTrackPosition(0, 0));
});

test("Sky Racers updates are restricted to world-two rooms", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());

  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "race-guard-w1", name: "Wrong World" }));
  await joined;
  const rejected = waitForMessage(socket, (message) => message.type === "error");
  socket.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));
  assert.equal((await rejected).code, "race_world_mismatch");
  assert.equal(service.rooms.get("race-guard-w1").racers.size, 0);
});

test("Build Lab block edits are rejected outside World 7", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "wrong-build-world-w1", name: "Builder" }));
  await joined;
  const rejected = waitForMessage(socket, (message) => message.type === "error");
  socket.send(JSON.stringify({ type: "build", action: "place", block: { id: "block_wrong01", x: 0, y: 0.45, z: 0, shape: 0, colour: 0 } }));
  assert.equal((await rejected).code, "build_world_mismatch");
  assert.equal(service.rooms.get("wrong-build-world-w1").buildBlocks.size, 0);
});

test("Sky Racers rooms reject standard movement packets", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "movement-guard-w2", name: "Racer" }));
  const welcome = await joined;
  const rejected = waitForMessage(socket, (message) => message.type === "error" && message.code === "movement_world_mismatch");
  socket.send(JSON.stringify({ type: "move", position: { x: 1, y: 0, z: 0, yaw: 0 } }));
  assert.equal((await rejected).code, "movement_world_mismatch");
  assert.equal([...service.clients][0].position.x, 0);
  assert.equal(service.rooms.get("movement-guard-w2").get(welcome.selfId).position.x, 0);
});

test("Sky Racers rejects track progress from a stationary racer", async (t) => {
  let currentTime = 1000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "race-stationary-guard-w2", name: "Stopped Racer" }));
  await joined;
  const initial = waitForMessage(socket, (message) => message.type === "race-state");
  socket.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));
  await initial;
  currentTime = 2000;
  const rejected = waitForMessage(socket, (message) => message.type === "error" && message.code === "race_state_rejected");
  socket.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0.01, 0), progress: 0.01, lane: 0, speed: 0, laps: 0 }));
  assert.equal((await rejected).code, "race_state_rejected");
  assert.equal([...service.rooms.get("race-stationary-guard-w2").racers.values()][0].progress, 0);
});

test("Sky Racers rejects positions away from the shared track", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "race-track-guard-w2", name: "Track Tester" }));
  await joined;
  const start = waitForMessage(socket, (message) => message.type === "race-state");
  socket.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 }));
  await start;
  const rejected = waitForMessage(socket, (message) => message.type === "error" && message.code === "race_state_rejected");
  socket.send(JSON.stringify({ type: "race", position: { x: 100, y: 7.5, z: 38 }, progress: 0, lane: 0, speed: 0, laps: 0 }));
  assert.equal((await rejected).code, "race_state_rejected");
  assert.equal([...service.rooms.get("race-track-guard-w2").racers.values()][0].position.x, 0);
});

test("Sky Racers rejects a position that does not match its claimed lane", async (t) => {
  const service = createMultiplayerServer();
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());

  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "race-lane-guard-w2", name: "Lane Tester" }));
  await joined;

  const accepted = waitForMessage(socket, (message) => message.type === "race-state");
  const start = { type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 };
  socket.send(JSON.stringify(start));
  await accepted;

  const rejected = waitForMessage(socket, (message) => message.type === "error" && message.code === "race_state_rejected");
  socket.send(JSON.stringify({ ...start, position: getRaceTrackPosition(0, 3), lane: 0 }));
  assert.equal((await rejected).code, "race_state_rejected");

  const racer = [...service.rooms.get("race-lane-guard-w2").racers.values()][0];
  assert.equal(racer.lane, 0);
  assert.deepEqual(racer.position, getRaceTrackPosition(0, 0));
});

test("Sky Racers rejects a race update after the injected server clock moves backward", async (t) => {
  let currentTime = 5000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const pilot = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  const observer = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => pilot.close());
  t.after(() => observer.close());

  const pilotJoined = waitForMessage(pilot, (message) => message.type === "joined");
  pilot.send(JSON.stringify({ type: "join", room: "race-clock-rollback-w2", name: "Pilot" }));
  await pilotJoined;
  const observerJoined = waitForMessage(observer, (message) => message.type === "joined");
  observer.send(JSON.stringify({ type: "join", room: "race-clock-rollback-w2", name: "Observer" }));
  await observerJoined;

  const initialState = waitForMessage(observer, (message) => message.type === "race-state");
  const start = { type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 0 };
  pilot.send(JSON.stringify(start));
  await initialState;

  const acceptedAt = service.rooms.get("race-clock-rollback-w2").racers.get([...service.rooms.get("race-clock-rollback-w2").racers.keys()][0]).updatedAt;
  assert.equal(acceptedAt, 5000);

  currentTime = 4000;
  const rejected = waitForMessage(pilot, (message) => message.type === "error" && message.code === "race_state_rejected");
  pilot.send(JSON.stringify(start));
  assert.equal((await rejected).code, "race_state_rejected");
  const racer = [...service.rooms.get("race-clock-rollback-w2").racers.values()][0];
  assert.equal(racer.updatedAt, 5000);
  assert.equal(racer.progress, 0);
});

test("Sky Racers lap counter is derived from a validated progress wrap", async (t) => {
  let currentTime = 1000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const pilot = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  const observer = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => pilot.close());
  t.after(() => observer.close());

  const pilotJoined = waitForMessage(pilot, (message) => message.type === "joined");
  pilot.send(JSON.stringify({ type: "join", room: "race-server-laps-w2", name: "Pilot" }));
  const pilotWelcome = await pilotJoined;
  const observerJoined = waitForMessage(observer, (message) => message.type === "joined");
  observer.send(JSON.stringify({ type: "join", room: "race-server-laps-w2", name: "Observer" }));
  await observerJoined;

  const firstBroadcast = waitForMessage(observer, (message) => message.type === "race-state");
  pilot.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 999 }));
  await firstBroadcast;

  const saved = service.rooms.get("race-server-laps-w2").racers.get(pilotWelcome.selfId);
  saved.progress = 0.99;
  saved.speed = 20;
  saved.position = getRaceTrackPosition(0.99, 0);
  saved.updatedAt = 1000;
  currentTime = 1200;

  const wrapBroadcast = waitForMessage(observer, (message) => message.type === "race-state");
  pilot.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0.005, 0), progress: 0.005, lane: 0, speed: 20, laps: 999 }));
  const wrapped = await wrapBroadcast;
  assert.equal(wrapped.racer.laps, 1);
  assert.equal(service.rooms.get("race-server-laps-w2").racers.get(pilotWelcome.selfId).laps, 1);
});


test("Sky Racers finish result is timed and broadcast by the server", async (t) => {
  let currentTime = 1000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const pilot = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  const observer = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => pilot.close());
  t.after(() => observer.close());

  const pilotJoined = waitForMessage(pilot, (message) => message.type === "joined");
  pilot.send(JSON.stringify({ type: "join", room: "race-server-finish-w2", name: "Pilot" }));
  const welcome = await pilotJoined;
  const observerJoined = waitForMessage(observer, (message) => message.type === "joined");
  observer.send(JSON.stringify({ type: "join", room: "race-server-finish-w2", name: "Observer" }));
  await observerJoined;

  const initialState = waitForMessage(observer, (message) => message.type === "race-state");
  pilot.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0 }));
  await initialState;

  const saved = service.rooms.get("race-server-finish-w2").racers.get(welcome.selfId);
  saved.progress = 0.99;
  saved.speed = 20;
  saved.laps = 2;
  saved.position = getRaceTrackPosition(0.99, 0);
  saved.startedAt = 1000;
  saved.updatedAt = 1000;
  currentTime = 1200;

  const pilotFinish = waitForMessage(pilot, (message) => message.type === "race-finished");
  const observerFinish = waitForMessage(observer, (message) => message.type === "race-finished");
  pilot.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0.005, 0), progress: 0.005, lane: 0, speed: 20, laps: 999 }));
  const [pilotResult, observerResult] = await Promise.all([pilotFinish, observerFinish]);
  for (const result of [pilotResult, observerResult]) {
    assert.equal(result.racerId, welcome.selfId);
    assert.equal(result.laps, 3);
    assert.equal(result.elapsedMs, 200);
  }
  assert.equal(service.rooms.get("race-server-finish-w2").racers.get(welcome.selfId).finishedAt, 1200);

  const rejected = waitForMessage(pilot, (message) => message.type === "error" && message.code === "race_already_finished");
  pilot.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0.01, 0), progress: 0.01, lane: 0, speed: 20 }));
  assert.equal((await rejected).code, "race_already_finished");
});


test("spawn movement grace is consumed by the first accepted movement update", async (t) => {
  const service = createMultiplayerServer({ clock: () => 1000 });
  const address = await service.listen();
  t.after(() => service.close());
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());

  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "one-time-spawn-grace", name: "Pilot" }));
  const welcome = await joined;
  const client = [...service.clients].find((entry) => entry.id === welcome.selfId);

  socket.send(JSON.stringify({ type: "move", position: { x: 2, y: 0, z: 0, yaw: 0 } }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(client.position, { x: 2, y: 0, z: 0, yaw: 0 });
  assert.equal(client.movementGraceRemaining, 0);

  const rejected = waitForMessage(socket, (message) => message.type === "error" && message.code === "movement_rejected");
  socket.send(JSON.stringify({ type: "move", position: { x: 4, y: 0, z: 0, yaw: 0 } }));
  assert.equal((await rejected).code, "movement_rejected");
  assert.deepEqual(client.position, { x: 2, y: 0, z: 0, yaw: 0 });
});


test("account data export is authenticated, scoped to the account, and excludes credentials", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-export-"));
  const authFilePath = join(directory, "accounts.json");
  const service = createMultiplayerServer({ authFilePath });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-password-12345" })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const first = await register("ExportPilot");
  await register("OtherPilot");
  const profileSave = await fetch(base + "/api/profile", {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + first.token },
    body: JSON.stringify({ profile: { avatar: "pilot", xp: 42, coins: 7 } })
  });
  assert.equal(profileSave.status, 200);
  const creatorProject = {
    name: "Export Test World", description: "A private draft for export coverage", genre: "Sandbox",
    objects: [{ type: "box", name: "Spawn platform", x: 0, y: 1, z: 0, scale: 2, color: "#33aaff" }]
  };
  const draftSave = await fetch(base + "/api/creator-projects", {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + first.token },
    body: JSON.stringify({ project: creatorProject })
  });
  assert.equal(draftSave.status, 200);
  const publish = await fetch(base + "/api/worlds", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + first.token },
    body: JSON.stringify({ project: creatorProject })
  });
  assert.equal(publish.status, 201);
  const published = await publish.json();
  const unauthorized = await fetch(base + "/api/account/export");
  assert.equal(unauthorized.status, 401);
  const response = await fetch(base + "/api/account/export", {
    headers: { authorization: "Bearer " + first.token }
  });
  assert.equal(response.status, 200);
  const exported = await response.json();
  assert.equal(exported.schemaVersion, 1);
  assert.equal(exported.account.username, "ExportPilot");
  assert.deepEqual(exported.account.profile, { avatar: "pilot", xp: 42, coins: 7 });
  assert.deepEqual(exported.social.friends, []);
  assert.equal(exported.creatorProjects.length, 1);
  assert.equal(exported.creatorProjects[0].name, "Export Test World");
  assert.equal(exported.creatorProjects[0].objects[0].type, "box");
  assert.equal(exported.publishedWorlds.length, 1);
  assert.equal(exported.publishedWorlds[0].id, published.world.id);
  assert.equal(exported.publishedWorlds[0].ownerName, "ExportPilot");
  assert.deepEqual(exported.submittedWorldReports, []);
  assert.equal(Object.hasOwn(exported.account, "passwordHash"), false);
  assert.equal(Object.hasOwn(exported.account, "salt"), false);
  const serialized = JSON.stringify(exported);
  assert.equal(serialized.includes(first.token), false);
  assert.equal(serialized.includes("passwordHash"), false);
  assert.equal(serialized.includes("OtherPilot"), false);
});


test("account session inventory shows only safe metadata and marks the current session", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-sessions-"));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + address.port;
  const register = await fetch(base + "/api/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "SessionPilot", password: "a-long-password-12345" })
  });
  assert.equal(register.status, 201);
  const first = await register.json();
  const login = await fetch(base + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "SessionPilot", password: "a-long-password-12345" })
  });
  assert.equal(login.status, 200);
  const second = await login.json();
  const unauthorized = await fetch(base + "/api/account/sessions");
  assert.equal(unauthorized.status, 401);
  const response = await fetch(base + "/api/account/sessions", {
    headers: { authorization: "Bearer " + first.token }
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.sessions.length, 2);
  assert.equal(result.sessions.filter((item) => item.current).length, 1);
  assert.equal(result.sessions.some((item) => Object.hasOwn(item, "token")), false);
  assert.equal(JSON.stringify(result).includes(first.token), false);
  assert.equal(JSON.stringify(result).includes(second.token), false);
  for (const session of result.sessions) {
    assert.equal(typeof session.createdAt, "string");
    assert.equal(typeof session.expiresAt, "string");
  }
  const revoke = await fetch(base + "/api/account/sessions/revoke-others", {
    method: "POST", headers: { authorization: "Bearer " + first.token }
  });
  assert.equal(revoke.status, 200);
  const after = await fetch(base + "/api/account/sessions", {
    headers: { authorization: "Bearer " + first.token }
  });
  assert.equal((await after.json()).sessions.length, 1);
});

test("admin overview exposes safe storage health only to allowlisted admins", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-admin-storage-health-"));
  const service = createMultiplayerServer({
    authFilePath: join(directory, "accounts.json"),
    adminUsernames: "StorageAdmin"
  });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-admin-password-123" })
    });
    assert.equal(response.status, 201);
    return (await response.json()).token;
  };
  const adminToken = await register("StorageAdmin");
  const playerToken = await register("StoragePlayer");
  const adminResponse = await fetch(base + "/api/admin/overview", {
    headers: { authorization: "Bearer " + adminToken }
  });
  assert.equal(adminResponse.status, 200);
  const payload = await adminResponse.json();
  assert.deepEqual(payload.runtime.storage, { ready: true, storage: "file" });
  assert.equal(JSON.stringify(payload).includes("passwordHash"), false);
  assert.equal(JSON.stringify(payload).includes(adminToken), false);
  const playerResponse = await fetch(base + "/api/admin/overview", {
    headers: { authorization: "Bearer " + playerToken }
  });
  assert.equal(playerResponse.status, 403);
  assert.deepEqual(await playerResponse.json(), { error: "admin_required" });
});

test("readiness fails when the configured PostgreSQL connection becomes unavailable", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-readiness-postgres-"));
  let unavailable = false;
  const state = { version: 1, accounts: {}, friendRequests: [], roomInvites: [], publishedWorlds: [], creatorProjects: [], worldReports: [], adminAuditLog: [] };
  const databasePool = {
    async query(sql) {
      if (sql === "SELECT 1") {
        if (unavailable) throw new Error("database unavailable");
        return { rows: [{ "?column?": 1 }] };
      }
      if (sql.includes("SELECT data FROM quanta_state")) return { rows: [{ data: state }] };
      return { rows: [] };
    }
  };
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json"), databasePool });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + address.port;
  const healthy = await fetch(base + "/ready");
  assert.equal(healthy.status, 200);
  assert.deepEqual(await healthy.json(), { ready: true, service: "quanta-multiplayer", storage: "postgresql" });
  const live = await fetch(base + "/health");
  assert.equal(live.status, 200);
  unavailable = true;
  const unhealthy = await fetch(base + "/ready");
  assert.equal(unhealthy.status, 503);
  assert.deepEqual(await unhealthy.json(), { ready: false, service: "quanta-multiplayer", storage: "postgresql" });
  const stillLive = await fetch(base + "/health");
  assert.equal(stillLive.status, 200);
});

test("account session API revokes one selected other session and preserves the current one", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-revoke-one-api-"));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + address.port;
  const credentials = { username: "OneSessionApi", password: "a-long-password-12345" };
  const register = await fetch(base + "/api/register", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(credentials)
  });
  assert.equal(register.status, 201);
  const first = await register.json();
  const login = await fetch(base + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(credentials)
  });
  assert.equal(login.status, 200);
  const second = await login.json();
  const socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "session-revoke-room", name: "Second Session", token: second.token }));
  await joined;
  const inventoryResponse = await fetch(base + "/api/account/sessions", { headers: { authorization: "Bearer " + first.token } });
  const inventory = await inventoryResponse.json();
  const target = inventory.sessions.find((session) => !session.current);
  assert.ok(target?.id);
  const revoked = await fetch(base + "/api/account/sessions/revoke", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + first.token },
    body: JSON.stringify({ sessionId: target.id })
  });
  assert.equal(revoked.status, 200);
  assert.deepEqual(await revoked.json(), { revoked: true });
  const signedOutMessage = await waitForMessage(socket, (message) => message.type === "error" && message.code === "session_signed_out");
  assert.equal(signedOutMessage.code, "session_signed_out");
  const current = await fetch(base + "/api/account/sessions", { headers: { authorization: "Bearer " + first.token } });
  assert.equal((await current.json()).sessions.length, 1);
  const other = await fetch(base + "/api/account/sessions", { headers: { authorization: "Bearer " + second.token } });
  assert.equal(other.status, 401);
});

test("account deletion API verifies the password, removes the account, and revokes every session", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-delete-api-"));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json") });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + address.port;
  const credentials = { username: "DeleteApiPilot", password: "a-long-api-delete-password-123" };
  const register = await fetch(base + "/api/register", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(credentials)
  });
  assert.equal(register.status, 201);
  const first = await register.json();
  const login = await fetch(base + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(credentials)
  });
  assert.equal(login.status, 200);
  const second = await login.json();

  const wrongPassword = await fetch(base + "/api/account", {
    method: "DELETE",
    headers: { "content-type": "application/json", authorization: "Bearer " + first.token },
    body: JSON.stringify({ currentPassword: "incorrect-password" })
  });
  assert.equal(wrongPassword.status, 401);
  const stillSignedIn = await fetch(base + "/api/account/sessions", {
    headers: { authorization: "Bearer " + first.token }
  });
  assert.equal((await stillSignedIn.json()).sessions.length, 2);

  const deletion = await fetch(base + "/api/account", {
    method: "DELETE",
    headers: { "content-type": "application/json", authorization: "Bearer " + first.token },
    body: JSON.stringify({ currentPassword: credentials.password })
  });
  assert.equal(deletion.status, 200);
  assert.deepEqual(await deletion.json(), { deleted: true, sessionsRevoked: 2 });

  for (const token of [first.token, second.token]) {
    const account = await fetch(base + "/api/account/sessions", {
      headers: { authorization: "Bearer " + token }
    });
    assert.equal(account.status, 401);
  }
  const loginAfterDeletion = await fetch(base + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(credentials)
  });
  assert.equal(loginAfterDeletion.status, 401);
});

test("account deletion API refuses to delete configured admin accounts", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-admin-delete-api-"));
  const service = createMultiplayerServer({
    authFilePath: join(directory, "accounts.json"),
    adminUsernames: "ProtectedApiAdmin"
  });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + address.port;
  const register = await fetch(base + "/api/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "ProtectedApiAdmin", password: "a-long-admin-api-password-123" })
  });
  assert.equal(register.status, 201);
  const admin = await register.json();
  const deletion = await fetch(base + "/api/account", {
    method: "DELETE",
    headers: { "content-type": "application/json", authorization: "Bearer " + admin.token },
    body: JSON.stringify({ currentPassword: "a-long-admin-api-password-123" })
  });
  assert.equal(deletion.status, 403);
  assert.deepEqual(await deletion.json(), { error: "admin_account_protected" });
  const stillExists = await fetch(base + "/api/account/sessions", {
    headers: { authorization: "Bearer " + admin.token }
  });
  assert.equal(stillExists.status, 200);
  assert.equal((await stillExists.json()).sessions.length, 1);
});


test("admin account directory API enforces access and returns bounded searchable pages", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-admin-directory-api-"));
  const service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json"), adminUsernames: "DirectoryAdmin" });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-directory-password-123" })
    });
    assert.equal(response.status, 201);
    return (await response.json()).token;
  };
  const adminToken = await register("DirectoryAdmin");
  const playerToken = await register("DirectoryPilot");
  for (let index = 0; index < 5; index++) await register("SearchPilot" + index);
  const unauthenticated = await fetch(base + "/api/admin/accounts");
  assert.equal(unauthenticated.status, 401);
  const forbidden = await fetch(base + "/api/admin/accounts", { headers: { authorization: "Bearer " + playerToken } });
  assert.equal(forbidden.status, 403);
  const headers = { authorization: "Bearer " + adminToken };
  const firstResponse = await fetch(base + "/api/admin/accounts?limit=2", { headers });
  assert.equal(firstResponse.status, 200);
  const first = await firstResponse.json();
  assert.equal(first.limit, 2);
  assert.equal(first.offset, 0);
  assert.equal(first.total, 7);
  assert.equal(first.accounts.length, 2);
  assert.equal(first.hasMore, true);
  const secondResponse = await fetch(base + "/api/admin/accounts?limit=2&offset=2", { headers });
  const second = await secondResponse.json();
  assert.equal(second.accounts.length, 2);
  assert.notEqual(first.accounts[0].id, second.accounts[0].id);
  const filteredResponse = await fetch(base + "/api/admin/accounts?q=searchpilot&limit=50", { headers });
  const filtered = await filteredResponse.json();
  assert.equal(filtered.total, 5);
  assert.ok(filtered.accounts.every((account) => account.username.startsWith("SearchPilot")));
  const defaults = await fetch(base + "/api/admin/accounts", { headers });
  const defaultPage = await defaults.json();
  assert.equal(defaultPage.limit, 50);
  assert.equal(defaultPage.offset, 0);
  assert.equal(defaultPage.accounts.length, 7);
  assert.equal(JSON.stringify(defaultPage).includes(adminToken), false);
  for (const query of ["limit=abc", "limit=1.5", "limit=0", "offset=-1", "offset=1.25"]) {
    const invalidPagination = await fetch(base + "/api/admin/accounts?" + query, { headers });
    assert.equal(invalidPagination.status, 400, query);
    assert.equal((await invalidPagination.json()).error, "invalid_account_pagination", query);
  }
  const capped = await fetch(base + "/api/admin/accounts?limit=500", { headers });
  assert.equal((await capped.json()).limit, 100);
  const distantPageResponse = await fetch(base + "/api/admin/accounts?offset=2000000", { headers });
  const distantPage = await distantPageResponse.json();
  assert.equal(distantPage.offset, 1000000);
  assert.deepEqual(distantPage.accounts, []);
  assert.equal(distantPage.hasMore, false);
  const malformedPath = await fetch(base + "/api/admin/accounts-extra", { headers });
  assert.equal(malformedPath.status, 404);
});


test("PostgreSQL-backed Build Lab room snapshots survive a multiplayer server restart", async (t) => {
  let accountState = null;
  const roomRows = new Map();
  const databasePool = {
    async query(sql, values = []) {
      if (sql.startsWith("CREATE TABLE")) return { rows: [] };
      if (sql.startsWith("SELECT data FROM quanta_state")) return { rows: accountState ? [{ data: accountState }] : [] };
      if (sql.startsWith("INSERT INTO quanta_state (id, version, data)")) {
        if (!accountState) accountState = JSON.parse(values[0]);
        return { rows: [] };
      }
      if (sql.startsWith("INSERT INTO quanta_state (id, version, data, updated_at)")) {
        accountState = JSON.parse(values[0]);
        return { rows: [] };
      }
      if (sql.startsWith("SELECT room_name, data FROM quanta_room_state")) {
        return { rows: [...roomRows].sort(([a], [b]) => a.localeCompare(b)).map(([room_name, data]) => ({ room_name, data })) };
      }
      if (sql.startsWith("INSERT INTO quanta_room_state")) {
        roomRows.set(values[0], JSON.parse(values[1]));
        return { rows: [] };
      }
      if (sql === "SELECT 1") return { rows: [{ "?column?": 1 }] };
      throw new Error("Unexpected SQL in multiplayer PostgreSQL integration test: " + sql);
    }
  };
  const directory = await mkdtemp(join(tmpdir(), "quanta-postgres-room-restart-"));
  const roomDataFilePath = join(directory, "rooms.json");
  let service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json"), roomDataFilePath, databasePool });
  let address = await service.listen();
  let socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  const joined = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "postgres-restart-w7", name: "Database Builder" }));
  await joined;

  const block = { id: "block_pgrestore1", x: 4, y: 0.45, z: -3, shape: 1, colour: 3 };
  const placed = waitForMessage(socket, (message) => message.type === "build-block-placed");
  socket.send(JSON.stringify({ type: "build", action: "place", block }));
  await placed;
  assert.deepEqual(roomRows.get("postgres-restart-w7"), { objectives: [], buildBlocks: [block] });
  await assert.rejects(stat(roomDataFilePath), { code: "ENOENT" });
  socket.close();
  await service.close();

  service = createMultiplayerServer({ authFilePath: join(directory, "accounts.json"), roomDataFilePath, databasePool });
  address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  socket = await connect(`ws://127.0.0.1:${address.port}/multiplayer`);
  t.after(() => socket.close());
  const restored = waitForMessage(socket, (message) => message.type === "joined");
  socket.send(JSON.stringify({ type: "join", room: "postgres-restart-w7", name: "Returning Builder" }));
  const welcome = await restored;
  assert.deepEqual(welcome.buildBlocks, [block]);
  assert.equal(welcome.players.length, 1);
});

test("admin audit HTTP endpoint enforces access, category filters and bounded pagination", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-admin-audit-api-"));
  const service = createMultiplayerServer({
    authFilePath: join(directory, "accounts.json"),
    adminUsernames: "AuditApiAdmin",
    moderatorUsernames: "AuditApiAdmin"
  });
  const address = await service.listen();
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + address.port;
  const register = async (username) => {
    const response = await fetch(base + "/api/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "a-long-audit-api-password-123" })
    });
    assert.equal(response.status, 201);
    return (await response.json()).token;
  };
  const adminToken = await register("AuditApiAdmin");
  const playerToken = await register("AuditApiPlayer");
  const accounts = await fetch(base + "/api/admin/accounts", {
    headers: { authorization: "Bearer " + adminToken }
  });
  const target = (await accounts.json()).accounts.find((account) => account.username === "AuditApiPlayer");
  const suspended = await fetch(base + "/api/admin/accounts/status", {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: "Bearer " + adminToken },
    body: JSON.stringify({ accountId: target.id, action: "suspend", reason: "API integration test" })
  });
  assert.equal(suspended.status, 200);
  const restored = await fetch(base + "/api/admin/accounts/status", {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: "Bearer " + adminToken },
    body: JSON.stringify({ accountId: target.id, action: "restore" })
  });
  assert.equal(restored.status, 200);

  assert.equal((await fetch(base + "/api/admin/audit")).status, 401);
  assert.equal((await fetch(base + "/api/admin/audit", {
    headers: { authorization: "Bearer " + playerToken }
  })).status, 403);

  const headers = { authorization: "Bearer " + adminToken };
  const firstResponse = await fetch(base + "/api/admin/audit?limit=1&offset=0&category=account", { headers });
  assert.equal(firstResponse.status, 200);
  const first = await firstResponse.json();
  assert.equal(first.total, 2);
  assert.equal(first.entries.length, 1);
  assert.equal(first.entries[0].category, "account");
  assert.equal(first.entries[0].action, "restore");
  assert.equal(first.hasMore, true);

  const secondResponse = await fetch(base + "/api/admin/audit?limit=1&offset=1&category=account", { headers });
  const second = await secondResponse.json();
  assert.equal(second.entries.length, 1);
  assert.equal(second.entries[0].action, "suspend");
  assert.equal(second.hasMore, false);

  const published = await fetch(base + "/api/worlds", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + adminToken },
    body: JSON.stringify({ project: { name: "Audit Test World", description: "Audit category integration test", genre: "Adventure", objects: [] } })
  });
  assert.equal(published.status, 201);
  const world = (await published.json()).world;
  const report = await fetch(base + "/api/worlds/" + world.id + "/report", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + playerToken },
    body: JSON.stringify({ reason: "misleading", note: "Audit category test" })
  });
  assert.equal(report.status, 201);
  const reportId = (await report.json()).report.id;
  const moderated = await fetch(base + "/api/moderation/reports", {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: "Bearer " + adminToken },
    body: JSON.stringify({ reportId, action: "hide_world" })
  });
  assert.equal(moderated.status, 200);

  const communityResponse = await fetch(base + "/api/admin/audit?category=community", { headers });
  assert.equal(communityResponse.status, 200);
  const communityPage = await communityResponse.json();
  assert.equal(communityPage.total, 1);
  assert.equal(communityPage.entries[0].category, "community");
  assert.equal(communityPage.entries[0].action, "hide_world");
  assert.equal(communityPage.entries[0].reportId, reportId);

  const invalidCategory = await fetch(base + "/api/admin/audit?category=payments", { headers });
  assert.equal(invalidCategory.status, 400);
  assert.equal((await invalidCategory.json()).error, "invalid_audit_category");

  for (const query of ["limit=abc", "limit=1.5", "limit=0", "offset=-1", "offset=1.25"]) {
    const invalidPagination = await fetch(base + "/api/admin/audit?" + query, { headers });
    assert.equal(invalidPagination.status, 400, query);
    assert.equal((await invalidPagination.json()).error, "invalid_audit_pagination", query);
  }

  const capped = await fetch(base + "/api/admin/audit?limit=500&offset=0", { headers });
  const cappedPage = await capped.json();
  assert.equal(cappedPage.limit, 100);
  const distantAuditResponse = await fetch(base + "/api/admin/audit?offset=2000000", { headers });
  const distantAuditPage = await distantAuditResponse.json();
  assert.equal(distantAuditPage.offset, 1000000);
  assert.deepEqual(distantAuditPage.entries, []);
  assert.equal(distantAuditPage.hasMore, false);

  const defaults = await fetch(base + "/api/admin/audit", { headers });
  const defaultPage = await defaults.json();
  assert.equal(defaultPage.limit, 50);
  assert.equal(defaultPage.offset, 0);
  assert.equal(defaultPage.total, 3);

  for (const query of ["limit=1&limit=2", "offset=0&offset=1", "category=account&category=community"]) {
    const duplicate = await fetch(base + "/api/admin/audit?" + query, { headers });
    assert.equal(duplicate.status, 400, query);
    assert.equal((await duplicate.json()).error, "duplicate_audit_parameter", query);
  }
  const duplicateAccountLimit = await fetch(base + "/api/admin/accounts?limit=10&limit=20", { headers });
  assert.equal(duplicateAccountLimit.status, 400);
  assert.equal((await duplicateAccountLimit.json()).error, "duplicate_account_parameter");
  const duplicateAccountSearch = await fetch(base + "/api/admin/accounts?q=Audit&q=Player", { headers });
  assert.equal(duplicateAccountSearch.status, 400);
  assert.equal((await duplicateAccountSearch.json()).error, "duplicate_account_parameter");

  const malformedPath = await fetch(base + "/api/admin/audit-extra", { headers });
  assert.equal(malformedPath.status, 404);
  assert.equal(JSON.stringify(defaultPage).includes(adminToken), false);
  assert.equal(JSON.stringify(defaultPage).includes(playerToken), false);
});

test("race lap totals are derived by the server and ignore client claims", async (t) => {
  let currentTime = 5000;
  const service = createMultiplayerServer({ clock: () => currentTime });
  const address = await service.listen();
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}/multiplayer`;
  const player = await connect(url);
  const observer = await connect(url);
  t.after(() => { player.close(); observer.close(); });

  const playerJoined = waitForMessage(player, (message) => message.type === "joined");
  player.send(JSON.stringify({ type: "join", room: "race-laps-w2", name: "Lap Tester" }));
  const welcome = await playerJoined;
  const observerJoined = waitForMessage(observer, (message) => message.type === "joined");
  observer.send(JSON.stringify({ type: "join", room: "race-laps-w2", name: "Observer" }));
  await observerJoined;

  const initialBroadcast = waitForMessage(observer, (message) => message.type === "race-state");
  player.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 900 }));
  await initialBroadcast;

  const racer = service.rooms.get("race-laps-w2").racers.get(welcome.selfId);
  assert.equal(racer.laps, 0);
  racer.progress = 0.999;
  racer.position = getRaceTrackPosition(0.999, 0);
  racer.updatedAt = currentTime;
  currentTime += 1000;

  const finishLineBroadcast = waitForMessage(observer, (message) => message.type === "race-state" && message.racer.laps === 1);
  player.send(JSON.stringify({ type: "race", position: getRaceTrackPosition(0, 0), progress: 0, lane: 0, speed: 0, laps: 900 }));
  const update = await finishLineBroadcast;
  assert.equal(update.racer.laps, 1);
  assert.equal(racer.laps, 1);
  assert.equal(racer.finishedAt, null);
});
