import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { mkdir, open, readFile, rename, stat, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { BUILD_BLOCK_ID_PATTERN, MAX_PLAYERS_PER_ROOM, OBJECTIVE_KEY_PATTERN, QUICK_CHAT_MESSAGES, ROOM_ID_PATTERN, normalizeDisplayName, parseClientMessage } from "./protocol.js";
import { AuthError, createAuthStore } from "./auth-store.js";
import { sendSocketMessage } from "./socket-send.js";
import { consumeActionRateLimit } from "./action-rate-limit.js";
import { isMovementWithinAllowance } from "./movement-validation.js";
import { isRaceStateAllowed } from "./race-validation.js";
import { isRacePositionOnTrack } from "./race-track.js";
import { isObjectiveAllowedInRoom } from "./objective-validation.js";
import { isRaceAllowedInRoom } from "./race-room-validation.js";
import { isBuildAllowedInRoom } from "./build-room-validation.js";
import { isMovementAllowedInRoom } from "./movement-room-validation.js";
import { removeClientFromRoom } from "./room-membership.js";
import { cleanupDisconnectedClient } from "./connection-cleanup.js";
import { getRoomJoinRejection } from "./room-join-policy.js";
import { getExistingRoomForRejoin } from "./room-rejoin.js";

const MAX_ROOMS = 500;
const MAX_CONNECTED_CLIENTS = 500;
const MAX_PLAYER_SPEED = 35;
const PLAYER_MOVEMENT_GRACE_DISTANCE = 2.5;
const MAX_MESSAGES_PER_SECOND = 40;
const MAX_PENDING_MESSAGES_PER_CLIENT = 80;
const MAX_RACE_UPDATES_PER_SECOND = 30;
const MAX_AUTH_ATTEMPT_BUCKETS = 4096;
const MAX_PAYLOAD_BYTES = 2048;
const MAX_OBJECTIVES_PER_ROOM = 128;
const MAX_PERSISTED_ROOMS = 500;
const MAX_ROOM_STATE_FILE_BYTES = 8 * 1024 * 1024;

function send(socket, message) {
  return sendSocketMessage(socket, message, WebSocket.OPEN);
}

export function createMultiplayerServer({ host = "127.0.0.1", port = 0, allowedOrigins = ["http://localhost:5173", "http://127.0.0.1:5173"], authFilePath = process.env.QUANTA_DATA_FILE || "./data/accounts.json", roomDataFilePath = process.env.QUANTA_ROOM_DATA_FILE || "./data/rooms.json", moderatorUsernames = process.env.QUANTA_MODERATOR_USERNAMES || "", adminUsernames = process.env.QUANTA_ADMIN_USERNAMES || "", heartbeatIntervalMs = 30000, clock = Date.now, httpHeadersTimeoutMs = 15000, httpRequestTimeoutMs = 30000, httpKeepAliveTimeoutMs = 5000, sessionTtlMs, maxSessions, maxRoomStateFileBytes = MAX_ROOM_STATE_FILE_BYTES, maxDatabaseFileBytes, databasePool } = {}) {
  if (typeof clock !== "function") throw new TypeError("clock must be a function");
  if (!Number.isSafeInteger(httpHeadersTimeoutMs) || httpHeadersTimeoutMs < 1) throw new RangeError("httpHeadersTimeoutMs must be a positive safe integer");
  if (!Number.isSafeInteger(httpRequestTimeoutMs) || httpRequestTimeoutMs < 1 || httpHeadersTimeoutMs > httpRequestTimeoutMs) throw new RangeError("httpRequestTimeoutMs must be a positive safe integer no smaller than httpHeadersTimeoutMs");
  if (!Number.isSafeInteger(httpKeepAliveTimeoutMs) || httpKeepAliveTimeoutMs < 1) throw new RangeError("httpKeepAliveTimeoutMs must be a positive safe integer");
  if (!Number.isInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 10) {
    throw new RangeError("heartbeatIntervalMs must be an integer of at least 10");
  }
  if (!Number.isSafeInteger(maxRoomStateFileBytes) || maxRoomStateFileBytes < 1) {
    throw new RangeError("maxRoomStateFileBytes must be a positive safe integer");
  }
  const rooms = new Map();
  const persistedRoomData = new Map();
  let roomStateWrite = Promise.resolve();
  let roomMutationWrite = Promise.resolve();
  function serializeRoomMutation(work) {
    const operation = roomMutationWrite.catch(() => {}).then(work);
    roomMutationWrite = operation;
    return operation;
  }
  function validSavedBlock(block) {
    return !!block && typeof block === "object" && !Array.isArray(block) &&
      typeof block.id === "string" && BUILD_BLOCK_ID_PATTERN.test(block.id) &&
      [block.x, block.y, block.z].every(Number.isFinite) &&
      Math.abs(block.x) <= 37 && Math.abs(block.z) <= 37 && block.y >= 0.45 && block.y <= 35 &&
      Number.isInteger(block.shape) && block.shape >= 0 && block.shape <= 2 &&
      Number.isInteger(block.colour) && block.colour >= 0 && block.colour <= 4;
  }
  async function loadRoomState() {
    const databaseSnapshots = await authStore.loadRoomSnapshots();
    if (databaseSnapshots !== null) {
      if (databaseSnapshots.length > MAX_PERSISTED_ROOMS) throw new Error("QUANTA room-state database exceeds the room limit");
      for (const [roomName, state, revision = 1] of databaseSnapshots) {
        if (!ROOM_ID_PATTERN.test(roomName) || !state || typeof state !== "object" || Array.isArray(state)) continue;
        const objectives = Array.isArray(state.objectives) ? [...new Set(state.objectives.filter((key) => typeof key === "string" && OBJECTIVE_KEY_PATTERN.test(key)))].slice(0, MAX_OBJECTIVES_PER_ROOM) : [];
        const buildBlocks = Array.isArray(state.buildBlocks) ? [...new Map(state.buildBlocks.filter(validSavedBlock).map((block) => [block.id, block])).values()].slice(0, 48) : [];
        persistedRoomData.set(roomName, { objectives, buildBlocks, revision: Number.isSafeInteger(revision) && revision > 0 ? revision : 1 });
      }
      return;
    }
    let raw;
    try {
      const details = await stat(roomDataFilePath);
      if (!details.isFile()) throw new Error("Invalid QUANTA room-state file type");
      if (details.size > maxRoomStateFileBytes) throw new Error("QUANTA room-state file exceeds the size limit");
      raw = await readFile(roomDataFilePath, "utf8");
    }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    const saved = JSON.parse(raw);
    if (!saved || saved.version !== 1 || !saved.rooms || typeof saved.rooms !== "object" || Array.isArray(saved.rooms)) throw new Error("Invalid QUANTA room-state file");
    const savedRoomEntries = Object.entries(saved.rooms);
    if (savedRoomEntries.length > MAX_PERSISTED_ROOMS) throw new Error("QUANTA room-state file exceeds the room limit");
    for (const [roomName, state] of savedRoomEntries) {
      if (!ROOM_ID_PATTERN.test(roomName) || !state || typeof state !== "object" || Array.isArray(state)) continue;
      const objectives = Array.isArray(state.objectives) ? [...new Set(state.objectives.filter((key) => typeof key === "string" && OBJECTIVE_KEY_PATTERN.test(key)))].slice(0, MAX_OBJECTIVES_PER_ROOM) : [];
      const buildBlocks = Array.isArray(state.buildBlocks) ? [...new Map(state.buildBlocks.filter(validSavedBlock).map((block) => [block.id, block])).values()].slice(0, 48) : [];
      if (objectives.length || buildBlocks.length) persistedRoomData.set(roomName, { objectives, buildBlocks });
    }
  }
  async function persistRoomState() {
    const snapshot = JSON.stringify({
      version: 1,
      rooms: Object.fromEntries([...persistedRoomData.entries()].sort(([a], [b]) => a.localeCompare(b)))
    });
    if (Buffer.byteLength(snapshot, "utf8") > maxRoomStateFileBytes) {
      throw new Error("QUANTA room-state file exceeds the size limit");
    }
    await mkdir(dirname(roomDataFilePath), { recursive: true });
    const temporaryPath = roomDataFilePath + "." + process.pid + "." + randomUUID() + ".tmp";
    let temporaryFile;
    try {
      temporaryFile = await open(temporaryPath, "wx", 0o600);
      await temporaryFile.writeFile(snapshot, "utf8");
      await temporaryFile.sync();
      await temporaryFile.close();
      temporaryFile = null;
      await rename(temporaryPath, roomDataFilePath);
    } catch (error) {
      await temporaryFile?.close().catch(() => {});
      await unlink(temporaryPath).catch(() => {});
      throw error;
    }
  }

  async function saveRoom(roomName, room) {
    const operation = roomStateWrite.catch(() => {}).then(async () => {
      const previous = persistedRoomData.get(roomName);
      if (!previous && persistedRoomData.size >= MAX_PERSISTED_ROOMS) throw new Error("QUANTA persisted room limit reached");
      const next = { objectives: [...room.objectives], buildBlocks: [...room.buildBlocks.values()] };
      const expectedRevision = previous?.revision ?? 0;
      persistedRoomData.set(roomName, { ...next, revision: expectedRevision });
      try {
        const base = previous ? { objectives: [...previous.objectives], buildBlocks: [...previous.buildBlocks] } : { objectives: [], buildBlocks: [] };
        const merged = await authStore.saveRoomSnapshotMerged(roomName, base, next, expectedRevision);
        if (!merged) await persistRoomState();
        else {
          room.objectives = new Set(merged.snapshot.objectives);
          room.buildBlocks = new Map(merged.snapshot.buildBlocks.map((block) => [block.id, block]));
          persistedRoomData.set(roomName, { ...merged.snapshot, revision: merged.revision });
        }
      } catch (error) {
        if (previous) persistedRoomData.set(roomName, previous);
        else persistedRoomData.delete(roomName);
        throw error;
      }
    });
    roomStateWrite = operation;
    await operation;
  }
  const authStore = createAuthStore({ filePath: authFilePath, moderatorUsernames, adminUsernames, ...(sessionTtlMs === undefined ? {} : { sessionTtlMs }), ...(maxSessions === undefined ? {} : { maxSessions }), ...(maxDatabaseFileBytes === undefined ? {} : { maxDatabaseFileBytes }), ...(databasePool ? { databasePool } : {}) });
  const authAttempts = new Map();
  const clients = new Set();
  const allowed = new Set(allowedOrigins);
  const httpServer = createServer(async (request, response) => {
    const origin = request.headers.origin;
    const originAllowed = !origin || allowed.has(origin);
    const corsHeaders = origin && allowed.has(origin) ? {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
      "access-control-allow-headers": "Authorization, Content-Type",
      "access-control-max-age": "600",
      "vary": "Origin"
    } : {};
    const sendJson = (status, body, extraHeaders = {}) => { response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...corsHeaders, ...extraHeaders }); response.end(JSON.stringify(body)); };
    if (request.url?.startsWith("/api/")) {
      if (!originAllowed) { sendJson(403, { error: "origin_not_allowed" }); return; }
      if (request.method === "OPTIONS") {
        if (!origin) { response.writeHead(403, { "cache-control": "no-store" }); response.end(); return; }
        response.writeHead(204, { ...corsHeaders, "cache-control": "no-store" });
        response.end();
        return;
      }
      const now = clock(), ip = request.socket.remoteAddress || "unknown";
      let window = authAttempts.get(ip);
      if (!window) {
        if (authAttempts.size >= MAX_AUTH_ATTEMPT_BUCKETS) {
          for (const [address, bucket] of authAttempts) {
            if (now - bucket.start >= 60000) authAttempts.delete(address);
          }
        }
        if (authAttempts.size >= MAX_AUTH_ATTEMPT_BUCKETS) {
          let earliestWindowExpiry = Number.POSITIVE_INFINITY;
          for (const bucket of authAttempts.values()) {
            earliestWindowExpiry = Math.min(earliestWindowExpiry, bucket.start + 60000);
          }
          const retryAfterSeconds = Math.max(1, Math.ceil((earliestWindowExpiry - now) / 1000));
          sendJson(429, { error: "rate_limited" }, { "retry-after": String(retryAfterSeconds) });
          return;
        }
        window = { start: now, count: 0 };
        authAttempts.set(ip, window);
      }
      if (now - window.start >= 60000) { window.start = now; window.count = 0; }
      window.count += 1;
      if (window.count > 20) {
        const retryAfterSeconds = Math.max(1, Math.ceil((window.start + 60000 - now) / 1000));
        sendJson(429, { error: "rate_limited" }, { "retry-after": String(retryAfterSeconds) });
        return;
      }
      try {
        let body = {};
        if (request.method !== "GET") {
          const contentType = request.headers["content-type"] || "";
          const normalizedContentType = contentType.toLowerCase();
          if (normalizedContentType !== "application/json" && !normalizedContentType.startsWith("application/json;")) {
            sendJson(415, { error: "unsupported_media_type" });
            return;
          }
          const declaredLength = request.headers["content-length"];
          if (declaredLength !== undefined && Number(declaredLength) > 40000) {
            request.resume();
            sendJson(413, { error: "request_too_large" });
            return;
          }
          const chunks = []; let size = 0;
          for await (const chunk of request) {
            size += chunk.length;
            if (size > 40000) {
              request.resume();
              sendJson(413, { error: "request_too_large" });
              return;
            }
            chunks.push(chunk);
          }
          body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          if (!body || typeof body !== "object" || Array.isArray(body)) { sendJson(400, { error: "invalid_json" }); return; }
        }
        const token = /^Bearer ([A-Za-z0-9_-]{30,80})$/.exec(request.headers.authorization || "")?.[1];
        if (request.method === "POST" && request.url === "/api/register") { sendJson(201, await authStore.register(body.username, body.password)); return; }
        if (request.method === "POST" && request.url === "/api/login") { sendJson(200, await authStore.login(body.username, body.password)); return; }
        if (request.method === "DELETE" && request.url === "/api/account") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          const account = await authStore.getAccount(token);
          if (!account) { sendJson(401, { error: "unauthorized" }); return; }
          const result = await authStore.deleteAccount(token, body.currentPassword);
          for (const client of clients) {
            if (client.accountId !== account.id) continue;
            leaveRoom(client); client.sessionToken = null; client.accountId = null; client.name = "Explorer";
            send(client.socket, { type: "error", code: "account_deleted" }); send(client.socket, { type: "left" });
          }
          sendJson(200, result); return;
        }
        if (request.method === "POST" && request.url === "/api/account/password") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          const account = await authStore.getAccount(token);
          if (!account) { sendJson(401, { error: "unauthorized" }); return; }
          const result = await authStore.changePassword(token, body.currentPassword, body.newPassword);
          for (const client of clients) {
            if (client.accountId !== account.id) continue;
            leaveRoom(client);
            client.sessionToken = null;
            client.accountId = null;
            client.name = "Explorer";
            send(client.socket, { type: "error", code: "session_signed_out" });
            send(client.socket, { type: "left" });
          }
          sendJson(200, result); return;
        }
        if (request.method === "GET" && request.url === "/api/account/sessions") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { sessions: await authStore.listAccountSessions(token) }); return;
        }
        if (request.method === "POST" && request.url === "/api/account/sessions/revoke") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          const account = await authStore.getAccount(token);
          if (!account) { sendJson(401, { error: "unauthorized" }); return; }
          const result = await authStore.revokeAccountSession(token, body.sessionId);
          for (const client of clients) {
            if (client.accountId !== account.id || client.sessionToken === token) continue;
            const stillActive = await authStore.getAccount(client.sessionToken).catch(() => null);
            if (stillActive) continue;
            leaveRoom(client);
            client.sessionToken = null;
            client.accountId = null;
            client.name = "Explorer";
            send(client.socket, { type: "error", code: "session_signed_out" });
            send(client.socket, { type: "left" });
          }
          sendJson(200, result); return;
        }
        if (request.method === "POST" && request.url === "/api/account/sessions/revoke-others") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          const account = await authStore.getAccount(token);
          if (!account) { sendJson(401, { error: "unauthorized" }); return; }
          const result = await authStore.revokeOtherSessions(token);
          for (const client of clients) {
            if (client.accountId !== account.id || client.sessionToken === token) continue;
            leaveRoom(client);
            client.sessionToken = null;
            client.accountId = null;
            client.name = "Explorer";
            send(client.socket, { type: "error", code: "session_signed_out" });
            send(client.socket, { type: "left" });
          }
          sendJson(200, result); return;
        }
        if (request.method === "POST" && request.url === "/api/logout") {
          if (token) {
            authStore.logout(token);
            for (const client of clients) {
              if (client.sessionToken !== token) continue;
              leaveRoom(client);
              client.sessionToken = null;
              client.accountId = null;
              client.name = "Explorer";
              send(client.socket, { type: "error", code: "session_signed_out" });
              send(client.socket, { type: "left" });
            }
          }
          sendJson(200, { ok: true }); return;
        }
        if (request.method === "PUT" && request.url === "/api/admin/accounts/status") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { result: await authStore.setAdminAccountStatus(token, body.accountId, body.action, body.reason) }); return;
        }
        if (request.method === "GET" && request.url?.startsWith("/api/admin/audit")) {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          const url = new URL(request.url, "http://quanta.local");
          if (url.pathname !== "/api/admin/audit") { sendJson(404, { error: "not_found" }); return; }
          if (["limit", "offset", "category"].some((key) => url.searchParams.getAll(key).length > 1)) {
            sendJson(400, { error: "duplicate_audit_parameter" }); return;
          }
          const rawLimit = url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : 50;
          const rawOffset = url.searchParams.has("offset") ? Number(url.searchParams.get("offset")) : 0;
          if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || !Number.isSafeInteger(rawOffset) || rawOffset < 0) {
            sendJson(400, { error: "invalid_audit_pagination" }); return;
          }
          const limit = rawLimit;
          const offset = rawOffset;
          const category = url.searchParams.get("category") || "";
          if (category && !["account", "community"].includes(category)) {
            sendJson(400, { error: "invalid_audit_category" }); return;
          }
          sendJson(200, await authStore.getAdminAuditLog(token, { limit, offset, category })); return;
        }
        if (request.method === "GET" && request.url?.startsWith("/api/admin/accounts")) {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          const url = new URL(request.url, "http://quanta.local");
          if (url.pathname !== "/api/admin/accounts") { sendJson(404, { error: "not_found" }); return; }
          if (["limit", "offset", "q"].some((key) => url.searchParams.getAll(key).length > 1)) {
            sendJson(400, { error: "duplicate_account_parameter" }); return;
          }
          const limitParam = url.searchParams.get("limit");
          const offsetParam = url.searchParams.get("offset");
          const rawLimit = limitParam === null ? 50 : Number(limitParam);
          const rawOffset = offsetParam === null ? 0 : Number(offsetParam);
          if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || !Number.isSafeInteger(rawOffset) || rawOffset < 0) {
            sendJson(400, { error: "invalid_account_pagination" }); return;
          }
          const limit = rawLimit;
          const offset = rawOffset;
          const page = await authStore.getAdminAccounts(token, {
            limit: Math.max(1, Math.min(100, limit)),
            offset: Math.max(0, Math.min(1000000, offset)),
            query: url.searchParams.get("q") || ""
          });
          sendJson(200, page); return;
        }
        if (request.method === "GET" && request.url === "/api/admin/overview") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          const overview = await authStore.getAdminOverview(token);
          const storage = await authStore.healthCheck();
          sendJson(200, { overview, runtime: { uptimeSeconds: Math.floor(process.uptime()), onlinePlayers: clients.size, activeRooms: rooms.size, nodeVersion: process.version, storage } }); return;
        }
        if (request.method === "GET" && request.url === "/api/account/export") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, await authStore.exportAccountData(token)); return;
        }
        if (request.method === "GET" && request.url === "/api/profile") {
          if (!token || !(await authStore.getAccount(token))) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { profile: await authStore.getProfile(token) }); return;
        }
        if (request.method === "PUT" && request.url === "/api/profile") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { profile: await authStore.saveProfile(token, body.profile) }); return;
        }
        if (request.method === "GET" && request.url === "/api/creator-projects") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { projects: await authStore.listCreatorProjects(token) }); return;
        }
        const creatorProjectPrefix = "/api/creator-projects/";
        const creatorProjectId = request.url?.startsWith(creatorProjectPrefix) ? request.url.slice(creatorProjectPrefix.length) : "";
        if (request.method === "GET" && /^[0-9a-f-]{36}$/i.test(creatorProjectId)) {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { project: await authStore.getCreatorProject(token, creatorProjectId) }); return;
        }
        if (request.method === "PUT" && request.url === "/api/creator-projects") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { project: await authStore.saveCreatorProject(token, body.project) }); return;
        }
        if (request.method === "DELETE" && request.url === "/api/creator-projects") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, await authStore.deleteCreatorProject(token, body.id)); return;
        }
        if (request.method === "GET" && request.url === "/api/worlds") {
          sendJson(200, { worlds: await authStore.listPublishedWorlds() }); return;
        }
        if (request.method === "GET" && request.url === "/api/worlds/mine") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { worlds: await authStore.listCreatorPublishedWorlds(token) }); return;
        }
        const worldRevisionsMatch = /^\/api\/worlds\/([0-9a-f-]{36})\/revisions$/i.exec(request.url || "");
        if (request.method === "GET" && worldRevisionsMatch) {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { revisions: await authStore.listPublishedWorldRevisions(token, worldRevisionsMatch[1]) }); return;
        }
        const worldRestoreMatch = /^\/api\/worlds\/([0-9a-f-]{36})\/restore$/i.exec(request.url || "");
        if (request.method === "POST" && worldRestoreMatch) {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { world: await authStore.restorePublishedWorldRevision(token, worldRestoreMatch[1], body.revision, body.expectedRevision) }); return;
        }
        const worldDetailId = request.url?.startsWith("/api/worlds/") ? request.url.slice(12) : "";
        if (request.method === "GET" && /^[0-9a-f-]{36}$/i.test(worldDetailId)) {
          sendJson(200, { world: await authStore.getPublishedWorld(worldDetailId) }); return;
        }
        const worldReportMatch = /^\/api\/worlds\/([0-9a-f-]{36})\/report$/i.exec(request.url || "");
        if (request.method === "POST" && worldReportMatch) {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(201, { report: await authStore.reportPublishedWorld(token, worldReportMatch[1], body.reason, body.note) }); return;
        }
        if (request.method === "GET" && request.url === "/api/moderation/reports") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { reports: await authStore.listModerationReports(token) }); return;
        }
        if (request.method === "PUT" && request.url === "/api/moderation/reports") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, { report: await authStore.moderateWorldReport(token, body.reportId, body.action) }); return;
        }
        if (request.method === "POST" && request.url === "/api/worlds") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(201, { world: await authStore.publishWorld(token, body.project) }); return;
        }
        if (request.method === "DELETE" && request.url === "/api/worlds") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, await authStore.unpublishWorld(token, body.id)); return;
        }
        if (request.method === "GET" && request.url === "/api/friends") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          const list = await authStore.listFriends(token);
          list.friends = list.friends.map((friend) => ({ ...friend, online: [...clients].some((client) => client.accountId === friend.id && !!client.room && client.socket.readyState === WebSocket.OPEN) }));
          sendJson(200, list); return;
        }
        if (request.method === "POST" && request.url === "/api/friends/request") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(201, { request: await authStore.requestFriend(token, body.username) }); return;
        }
        if (request.method === "POST" && request.url === "/api/friends/respond") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, await authStore.respondFriendRequest(token, body.requestId, body.accept)); return;
        }
        if (request.method === "DELETE" && request.url === "/api/friends/request") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, await authStore.cancelFriendRequest(token, body.requestId)); return;
        }
        if (request.method === "GET" && request.url === "/api/room-invites") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, await authStore.listRoomInvites(token)); return;
        }
        if (request.method === "POST" && request.url === "/api/room-invites") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(201, { invite: await authStore.createRoomInvite(token, body.friendId, body.room) }); return;
        }
        if (request.method === "POST" && request.url === "/api/room-invites/accept") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          sendJson(200, await authStore.acceptRoomInvite(token, body.inviteId)); return;
        }
        if (request.method === "DELETE" && request.url === "/api/room-invites") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          const invites = await authStore.listRoomInvites(token);
          const revokedInvite = invites.outgoing.find((invite) => invite.id === body.inviteId);
          const result = await authStore.cancelRoomInvite(token, body.inviteId);
          if (revokedInvite?.to?.id) {
            for (const client of clients) {
              if (client.accountId !== revokedInvite.to.id || client.room !== revokedInvite.room || !client.sessionToken) continue;
              let access;
              try { access = await authStore.authorizeRoomJoin(client.sessionToken, client.room); }
              catch { access = { private: true, allowed: false }; }
              if (access.private && !access.allowed) {
                leaveRoom(client);
                send(client.socket, { type: "error", code: "private_room_access_revoked" });
                send(client.socket, { type: "left" });
              }
            }
          }
          sendJson(200, result); return;
        }
        if (request.method === "DELETE" && request.url === "/api/friends") {
          if (!token) { sendJson(401, { error: "unauthorized" }); return; }
          const actor = await authStore.getAccount(token);
          const result = await authStore.removeFriend(token, body.friendId);
          for (const client of clients) {
            if (!client.room || !client.sessionToken || (client.accountId !== actor?.id && client.accountId !== body.friendId)) continue;
            let access;
            try { access = await authStore.authorizeRoomJoin(client.sessionToken, client.room); }
            catch { access = { private: true, allowed: false }; }
            if (access.private && !access.allowed) {
              leaveRoom(client);
              send(client.socket, { type: "error", code: "private_room_access_revoked" });
              send(client.socket, { type: "left" });
            }
          }
          sendJson(200, result); return;
        }
        sendJson(404, { error: "not_found" }); return;
      } catch (error) {
        const status = error instanceof AuthError ? error.status : error instanceof SyntaxError ? 400 : 500;
        sendJson(status, { error: error instanceof AuthError ? error.code : status === 400 ? "invalid_json" : "server_error" }); return;
      }
    }
    if (request.method === "GET" && request.url === "/health") {
      const body = JSON.stringify({ ok: true, service: "quanta-multiplayer", rooms: rooms.size, players: clients.size });
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(body);
      return;
    }
    if (request.method === "GET" && request.url === "/ready") {
      const storage = await authStore.healthCheck();
      const ready = !closing && storage.ready;
      const body = JSON.stringify({ ready, service: "quanta-multiplayer", storage: storage.storage });
      response.writeHead(ready ? 200 : 503, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      response.end(body);
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "not_found" }));
  });
  httpServer.headersTimeout = httpHeadersTimeoutMs;
  httpServer.requestTimeout = httpRequestTimeoutMs;
  httpServer.keepAliveTimeout = httpKeepAliveTimeoutMs;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES, perMessageDeflate: false });

  function leaveRoom(client) {
    removeClientFromRoom(rooms, client, (peer, message) => send(peer.socket, message));
  }

  httpServer.on("upgrade", (request, socket, head) => {
    const origin = request.headers.origin;
    const originAllowed = origin ? allowed.has(origin) : process.env.NODE_ENV !== "production";
    if (request.url !== "/multiplayer" || !originAllowed) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, request));
  });

  wss.on("connection", (socket) => {
    if (clients.size >= MAX_CONNECTED_CLIENTS) { socket.close(1013, "server busy"); return; }
    const client = { id: randomUUID(), name: "Explorer", room: null, accountId: null, sessionToken: null, position: { x: 0, y: 0, z: 0, yaw: 0 }, movementSequence: 0, movementGraceRemaining: PLAYER_MOVEMENT_GRACE_DISTANCE, raceSequence: 0, socket, connected: true, alive: true, messageWindow: clock(), messageCount: 0, lastQuickChatAt: 0 };
    clients.add(client);
    let messageQueue = Promise.resolve();
    let pendingMessages = 0;
    socket.on("pong", () => { client.alive = true; });
    socket.on("message", (raw) => {
      const receivedAt = clock();
      if (receivedAt < client.messageWindow || receivedAt - client.messageWindow >= 1000) { client.messageWindow = receivedAt; client.messageCount = 0; }
      client.messageCount += 1;
      if (client.messageCount > MAX_MESSAGES_PER_SECOND) { socket.close(1008, "rate limit"); return; }
      if (pendingMessages >= MAX_PENDING_MESSAGES_PER_CLIENT) { socket.close(1013, "message queue full"); return; }
      pendingMessages += 1;
      messageQueue = messageQueue.then(async () => {
      if (!client.connected || socket.readyState !== WebSocket.OPEN) return;
      const now = clock();
      const message = parseClientMessage(raw);
      if (!message) { send(socket, { type: "error", code: "invalid_message" }); return; }

      if (message.type === "join") {
        let account = null;
        if (message.token) {
          try { account = await authStore.getAccount(message.token); }
          catch { send(socket, { type: "error", code: "account_verification_unavailable" }); return; }
          if (!account) { send(socket, { type: "error", code: "account_session_invalid" }); return; }
        }
        if (!client.connected) return;
        // Keep the final private-room authorization check immediately before
        // the synchronous room-membership mutation. A revocation during
        // account lookup must not leave a stale authorization decision.
        try {
          const roomAccess = await authStore.authorizeRoomJoin(message.token || null, message.room);
          if (roomAccess.private && !roomAccess.allowed) { send(socket, { type: "error", code: "private_room_invite_required" }); return; }
        } catch { send(socket, { type: "error", code: "private_room_verification_unavailable" }); return; }
        if (!client.connected) return;
        let room = rooms.get(message.room);
        // A repeated join refreshes the snapshot without changing room state.
        const existingRoom = getExistingRoomForRejoin(rooms, client, message.room);
        if (existingRoom) {
          room = existingRoom;
          client.accountId = account?.id || null;
          client.sessionToken = message.token || null;
          client.name = account?.username || normalizeDisplayName(message.name);
          send(socket, { type: "joined", room: client.room, selfId: client.id, players: [...room.values()].filter((peer) => peer !== client).map(({ id, name, position, movementSequence }) => ({ id, name, position, sequence: movementSequence })), objectives: [...room.objectives], buildBlocks: [...room.buildBlocks.values()], racePlayers: [...room.racers.values()].filter((racer) => racer.id !== client.id).map((racer) => ({ ...racer, serverTime: racer.updatedAt })) });
          return;
        }
        // Evaluate admission before leaving the current room so a rejected
        // destination never drops an already-connected player.
        const currentRoom = client.room ? rooms.get(client.room) : null;
        const rejection = getRoomJoinRejection({
          clientId: client.id,
          currentRoom: client.room === message.room ? null : currentRoom,
          destinationRoom: room,
          roomCount: rooms.size,
          maxRooms: MAX_ROOMS,
          maxPlayersPerRoom: MAX_PLAYERS_PER_ROOM,
        });
        if (rejection) { send(socket, { type: "error", code: rejection }); return; }
        leaveRoom(client);
        room = rooms.get(message.room);
        if (!room) {
          room = new Map();
          const savedRoom = persistedRoomData.get(message.room);
          room.objectives = new Set(savedRoom?.objectives || []);
          room.buildBlocks = new Map((savedRoom?.buildBlocks || []).map((block) => [block.id, block]));
          room.racers = new Map();
          rooms.set(message.room, room);
        }
        client.room = message.room;
        client.accountId = account?.id || null;
        client.sessionToken = message.token || null;
        client.name = account?.username || normalizeDisplayName(message.name);
        client.position = { x: 0, y: 0, z: 0, yaw: 0 };
        // Start movement validation at spawn so the first client update is
        // subject to the same speed/grace-distance limits as later updates.
        client.lastPositionAt = now;
        client.movementGraceRemaining = PLAYER_MOVEMENT_GRACE_DISTANCE;
        room.set(client.id, client);
        send(socket, { type: "joined", room: client.room, selfId: client.id, players: [...room.values()].filter((peer) => peer !== client).map(({ id, name, position, movementSequence }) => ({ id, name, position, sequence: movementSequence })), objectives: [...room.objectives], buildBlocks: [...room.buildBlocks.values()], racePlayers: [...room.racers.values()].filter((racer) => racer.id !== client.id).map((racer) => ({ ...racer, serverTime: racer.updatedAt })) });
        for (const peer of room.values()) if (peer !== client) send(peer.socket, { type: "player-joined", player: { id: client.id, name: client.name, position: client.position, sequence: client.movementSequence } });
        return;
      }

      if (message.type === "leave") { leaveRoom(client); send(socket, { type: "left" }); return; }
      if (message.type === "quick-chat") {
        if (!client.room) { send(socket, { type: "error", code: "join_room_first" }); return; }
        const now = clock();
        if (now - client.lastQuickChatAt < 1200) { send(socket, { type: "error", code: "quick_chat_cooldown" }); return; }
        client.lastQuickChatAt = now;
        const room = rooms.get(client.room);
        if (!room) return;
        const packet = { type: "quick-chat", id: client.id, name: client.name, key: message.key, text: QUICK_CHAT_MESSAGES[message.key], sentAt: now };
        for (const peer of room.values()) send(peer.socket, packet);
        return;
      }
      if (message.type === "objective") {
        if (!consumeActionRateLimit(client, now)) { send(socket, { type: "error", code: "world_action_rate_limited" }); return; }
        if (!client.room) { send(socket, { type: "error", code: "join_room_first" }); return; }
        const roomName = client.room;
        if (!isObjectiveAllowedInRoom(message.key, roomName)) {
          send(socket, { type: "error", code: "objective_world_mismatch" });
          return;
        }
        await serializeRoomMutation(async () => {
          const room = rooms.get(roomName);
          if (!room || client.room !== roomName) return;
          if (room.objectives.has(message.key)) { send(socket, { type: "objective-already-collected", key: message.key }); return; }
          if (room.objectives.size >= MAX_OBJECTIVES_PER_ROOM) { send(socket, { type: "error", code: "objective_limit" }); return; }
          room.objectives.add(message.key);
          try { await saveRoom(roomName, room); }
          catch { room.objectives.delete(message.key); send(socket, { type: "error", code: "room_state_save_failed" }); return; }
          for (const peer of room.values()) send(peer.socket, { type: "objective-collected", key: message.key, collectorId: client.id });
        });
        return;
      }
      if (message.type === "build") {
        if (!consumeActionRateLimit(client, now)) { send(socket, { type: "error", code: "world_action_rate_limited" }); return; }
        if (!client.room) { send(socket, { type: "error", code: "join_room_first" }); return; }
        if (!isBuildAllowedInRoom(client.room)) {
          send(socket, { type: "error", code: "build_world_mismatch" });
          return;
        }
        const roomName = client.room;
        await serializeRoomMutation(async () => {
          const room = rooms.get(roomName);
          if (!room || client.room !== roomName) return;
          if (message.action === "place") {
            const existing = room.buildBlocks.get(message.block.id);
            if (!existing && room.buildBlocks.size >= 48) { send(socket, { type: "error", code: "build_limit" }); return; }
            room.buildBlocks.set(message.block.id, message.block);
            try { await saveRoom(roomName, room); }
            catch { if (existing) room.buildBlocks.set(message.block.id, existing); else room.buildBlocks.delete(message.block.id); send(socket, { type: "error", code: "room_state_save_failed" }); return; }
            for (const peer of room.values()) send(peer.socket, { type: "build-block-placed", block: message.block, builderId: client.id });
            return;
          }
          if (message.action === "remove") {
            if (!room.buildBlocks.has(message.id)) return;
            const removedBlock = room.buildBlocks.get(message.id);
            room.buildBlocks.delete(message.id);
            try { await saveRoom(roomName, room); }
            catch { room.buildBlocks.set(message.id, removedBlock); send(socket, { type: "error", code: "room_state_save_failed" }); return; }
            for (const peer of room.values()) send(peer.socket, { type: "build-block-removed", id: message.id, builderId: client.id });
          }
        });
        return;
      }
      if (message.type === "race") {
        const now = clock();
        if (!client.room) { send(socket, { type: "error", code: "join_room_first" }); return; }
        if (!isRaceAllowedInRoom(client.room)) {
          send(socket, { type: "error", code: "race_world_mismatch" });
          return;
        }
        if (!consumeActionRateLimit(client, now, MAX_RACE_UPDATES_PER_SECOND, 1000)) {
          send(socket, { type: "error", code: "race_rate_limited" });
          return;
        }
        const room = rooms.get(client.room);
        if (!room) return;
        const previous = room.racers.get(client.id);
        if (previous?.finishedAt !== null && previous?.finishedAt !== undefined) {
          send(socket, { type: "error", code: "race_already_finished" });
          return;
        }
        const laps = previous
          ? previous.laps + (message.progress < previous.progress - 0.0001 ? 1 : 0)
          : 0;
        // Validate and store a server-derived lap count; never trust the
        // client's claimed counter, even as an input to lap-transition checks.
        const acceptedMessage = { ...message, laps };
        if (!isRaceStateAllowed(previous, acceptedMessage, now) ||
            !isRacePositionOnTrack(message.position, message.progress, message.lane)) {
          send(socket, { type: "error", code: "race_state_rejected" });
          return;
        }
        const startedAt = previous?.startedAt ?? now;
        const finishedAt = laps >= 3 ? now : null;
        client.raceSequence += 1;
        const state = { id: client.id, name: client.name, position: message.position, progress: message.progress, lane: message.lane, speed: message.speed, laps, sequence: client.raceSequence, startedAt, finishedAt, updatedAt: now };
        room.racers.set(client.id, state);
        const publicState = { id: state.id, name: state.name, position: state.position, progress: state.progress, lane: state.lane, speed: state.speed, laps: state.laps, sequence: state.sequence, serverTime: state.updatedAt };
        for (const peer of room.values()) if (peer !== client) send(peer.socket, { type: "race-state", racer: publicState });
        if (finishedAt !== null) {
          const result = { type: "race-finished", racerId: state.id, name: state.name, laps: state.laps, elapsedMs: Math.max(0, finishedAt - startedAt) };
          for (const peer of room.values()) send(peer.socket, result);
        }
        return;
      }
      if (message.type === "move") {
        if (!consumeActionRateLimit(client, now, 30, 1000)) { send(socket, { type: "error", code: "movement_rate_limited" }); return; }
        if (!client.room) { send(socket, { type: "error", code: "join_room_first" }); return; }
        const room = rooms.get(client.room);
        if (!room) return;
        if (!isMovementAllowedInRoom(client.room)) {
          send(socket, { type: "error", code: "movement_world_mismatch" });
          return;
        }
        if (client.lastPositionAt !== null) {
          const elapsed = Math.min(2, Math.max(0, (now - client.lastPositionAt) / 1000));
          if (!isMovementWithinAllowance(client.position, message.position, elapsed, MAX_PLAYER_SPEED, client.movementGraceRemaining)) {
            send(socket, { type: "error", code: "movement_rejected" });
            return;
          }
        }
        // Spawn grace is a one-time allowance, not a per-packet teleport budget.
        client.movementGraceRemaining = 0;
        client.position = message.position;
        client.lastPositionAt = now;
        client.movementSequence += 1;
        for (const peer of room.values()) if (peer !== client) send(peer.socket, { type: "player-moved", id: client.id, name: client.name, position: client.position, sequence: client.movementSequence, serverTime: now });
      }
      }).catch(() => { if (client.connected) send(socket, { type: "error", code: "server_error" }); }).finally(() => { pendingMessages -= 1; });
    });
    const cleanupConnection = () => cleanupDisconnectedClient(clients, rooms, client, (peer, message) => send(peer.socket, message));
    socket.on("close", cleanupConnection);
    socket.on("error", cleanupConnection);
  });

  let heartbeatWork = Promise.resolve();
  let closePromise = null;
  let listenPromise = null;
  let closing = false;
  const heartbeat = setInterval(() => {
    heartbeatWork = heartbeatWork.catch(() => {}).then(async () => {
      for (const client of clients) {
        if (client.sessionToken) {
          let account = null;
          let lookupFailed = false;
          try { account = await authStore.getAccount(client.sessionToken); }
          catch { lookupFailed = true; }
          if (!lookupFailed && !account) {
            leaveRoom(client);
            client.sessionToken = null;
            client.accountId = null;
            client.name = "Explorer";
            send(client.socket, { type: "error", code: "session_expired" });
            send(client.socket, { type: "left" });
          }
        }
        if (!client.alive) { client.socket.terminate(); continue; }
        client.alive = false;
        if (client.socket.readyState === WebSocket.OPEN) client.socket.ping();
      }
    });
  }, heartbeatIntervalMs);
  heartbeat.unref();

  return {
    rooms,
    clients,
    httpServer,
    listen() {
      if (closing) return Promise.reject(new Error("QUANTA server is closing or closed"));
      if (listenPromise) return listenPromise;
      listenPromise = (async () => {
        await authStore.ready();
        await loadRoomState();
        if (closing) throw new Error("QUANTA server is closing or closed");
        await new Promise((resolve, reject) => {
          const onError = (error) => { httpServer.off("listening", onListening); reject(error); };
          const onListening = () => { httpServer.off("error", onError); resolve(); };
          httpServer.once("error", onError);
          httpServer.once("listening", onListening);
          httpServer.listen(port, host);
        });
        return httpServer.address();
      })();
      listenPromise.catch(() => { listenPromise = null; });
      return listenPromise;
    },
    close() {
      if (closePromise) return closePromise;
      closing = true;
      closePromise = (async () => {
        clearInterval(heartbeat);
        // Let an in-flight startup settle before deciding which listeners need closing.
        // A failed or cancelled startup never started the WebSocket server.
        if (listenPromise) await listenPromise.catch(() => {});
        await heartbeatWork.catch(() => {});
        for (const client of clients) client.socket.terminate();
        if (httpServer.listening) {
          await new Promise((resolve) => wss.close(() => resolve()));
          await new Promise((resolve) => httpServer.close(() => resolve()));
        }
        await roomStateWrite.catch(() => {});
        await authStore.close();
      })();
      return closePromise;
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const allowedOrigins = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(",").map((value) => value.trim()).filter(Boolean) : ["http://localhost:5173", "http://127.0.0.1:5173"];
  const service = createMultiplayerServer({ host: process.env.HOST || "0.0.0.0", port: Number(process.env.PORT) || 8787, allowedOrigins });
  service.listen().then((address) => {
    console.log("QUANTA multiplayer listening on " + JSON.stringify(address));
    console.log("Allowed browser origins: " + (allowedOrigins.length ? allowedOrigins.join(", ") : "local development only"));
  }).catch((error) => { console.error(error); process.exitCode = 1; });
}
