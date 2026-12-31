import { Pool } from "pg";
import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { chmod, copyFile, mkdir, open, readFile, rename, stat, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { normalizeAtmosphere } from "../src/creator-atmosphere.js";
import { BUILD_BLOCK_ID_PATTERN, isSupportedObjectiveKey, OBJECTIVE_KEY_PATTERN } from "./protocol.js";

const scrypt = promisify(scryptCallback);
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_FRIENDS_PER_ACCOUNT = 200;
const MAX_PENDING_FRIEND_REQUESTS_PER_ACCOUNT = 100;
const MAX_PENDING_FRIEND_REQUESTS_TOTAL = 10000;
const MAX_ACCOUNT_DATABASE_FILE_BYTES = 32 * 1024 * 1024;
const MAX_ROOM_OBJECTIVES = 128;
const MAX_ROOM_BUILD_BLOCKS = 48;

function isValidRoomSnapshot(roomName, snapshot) {
  if (typeof roomName !== "string" || !/^[a-zA-Z0-9_-]{1,48}$/.test(roomName) ||
      !snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) ||
      !Array.isArray(snapshot.objectives) || snapshot.objectives.length > MAX_ROOM_OBJECTIVES ||
      !snapshot.objectives.every(isSupportedObjectiveKey) ||
      new Set(snapshot.objectives).size !== snapshot.objectives.length ||
      !Array.isArray(snapshot.buildBlocks) || snapshot.buildBlocks.length > MAX_ROOM_BUILD_BLOCKS) return false;

  const blockIds = new Set();
  for (const block of snapshot.buildBlocks) {
    if (!block || typeof block !== "object" || Array.isArray(block) ||
        typeof block.id !== "string" || !BUILD_BLOCK_ID_PATTERN.test(block.id) ||
        ![block.x, block.y, block.z].every(Number.isFinite) ||
        Math.abs(block.x) > 37 || Math.abs(block.z) > 37 || block.y < 0.45 || block.y > 35 ||
        !Number.isInteger(block.shape) || block.shape < 0 || block.shape > 2 ||
        !Number.isInteger(block.colour) || block.colour < 0 || block.colour > 4 ||
        blockIds.has(block.id)) return false;
    blockIds.add(block.id);
  }
  return true;
}


export class AuthError extends Error {
  constructor(code, status = 400) { super(code); this.name = "AuthError"; this.code = code; this.status = status; }
}

const MAX_PUBLISHED_WORLD_REVISIONS = 10;

function snapshotPublishedWorld(world, clock = Date.now) {
  return {
    revision: Number.isInteger(world.revision) && world.revision > 0 ? world.revision : 1,
    name: world.name,
    description: world.description || "",
    genre: world.genre || "Other",
    thumbnail: world.thumbnail || "",
    atmosphere: normalizeAtmosphere(world.atmosphere),
    objects: JSON.parse(JSON.stringify(Array.isArray(world.objects) ? world.objects : [])),
    updatedAt: world.updatedAt || world.publishedAt || new Date(clock()).toISOString()
  };
}

function summarizePublishedWorldRevision(version, currentRevision) {
  return {
    revision: version.revision,
    name: version.name,
    description: version.description || "",
    genre: version.genre || "Other",
    objectCount: Array.isArray(version.objects) ? version.objects.length : 0,
    thumbnail: version.thumbnail || "",
    updatedAt: version.updatedAt || null,
    isCurrent: version.revision === currentRevision
  };
}

export function createAuthStore({ filePath = process.env.QUANTA_DATA_FILE || "./data/accounts.json", sessionTtlMs = SESSION_TTL_MS, maxSessions = 10000, maxDatabaseFileBytes = MAX_ACCOUNT_DATABASE_FILE_BYTES, moderatorUsernames = process.env.QUANTA_MODERATOR_USERNAMES || "", adminUsernames = process.env.QUANTA_ADMIN_USERNAMES || "", databaseUrl = process.env.DATABASE_URL || "", databasePool = null, clock = Date.now } = {}) {
  if (!Number.isSafeInteger(sessionTtlMs) || sessionTtlMs < 1) throw new RangeError("sessionTtlMs must be a positive safe integer");
  if (!Number.isSafeInteger(maxSessions) || maxSessions < 1) throw new RangeError("maxSessions must be a positive safe integer");
  if (!Number.isSafeInteger(maxDatabaseFileBytes) || maxDatabaseFileBytes < 1) throw new RangeError("maxDatabaseFileBytes must be a positive safe integer");
  if (typeof clock !== "function") throw new TypeError("clock must be a function");
  const sessions = new Map();
  const ownsDatabasePool = !databasePool && !!databaseUrl;
  const postgresPool = databasePool || (databaseUrl ? new Pool({ connectionString: databaseUrl, max: Number(process.env.PGPOOL_MAX) || 10, ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: true } : undefined }) : null);
  let postgresReady = false;
  let database = null;
  let databaseLoadPromise = null;
  let writeQueue = Promise.resolve();
  let roomSnapshotWrite = Promise.resolve();
  let roomTableReadyPromise = null;
  let accountMutationQueue = Promise.resolve();
  const pendingUsernames = new Set();
  const adminNames = new Set((Array.isArray(adminUsernames) ? adminUsernames : String(adminUsernames).split(","))
    .filter((value) => typeof value === "string")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => USERNAME_PATTERN.test(value)));
  const moderatorNames = new Set((Array.isArray(moderatorUsernames) ? moderatorUsernames : String(moderatorUsernames).split(","))
    .filter((value) => typeof value === "string")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => USERNAME_PATTERN.test(value)));
  function requireModerator(account) {
    if (!account || !moderatorNames.has(account.username.toLowerCase())) throw new AuthError("moderator_required", 403);
  }

  function serializeAccountMutation(operation) {
    const result = accountMutationQueue.catch(() => {}).then(operation);
    accountMutationQueue = result;
    return result;
  }

  const backupFilePath = filePath + ".bak";

  function normalizeDatabase(parsed) {
    if (parsed && Number.isInteger(parsed.version) && parsed.version > 1) {
      const error = new Error("unsupported_store_version");
      error.code = "unsupported_store_version";
      throw error;
    }
    if (!parsed || parsed.version !== 1 || !parsed.accounts || typeof parsed.accounts !== "object" || Array.isArray(parsed.accounts)) {
      throw new Error("invalid_store");
    }
    for (const collectionName of ["friendRequests", "roomInvites", "publishedWorlds", "creatorProjects", "worldReports", "adminAuditLog"]) {
      if (parsed[collectionName] === undefined) parsed[collectionName] = [];
      else if (!Array.isArray(parsed[collectionName])) throw new Error("invalid_store");
    }
    const accountIds = new Set();
    for (const [key, account] of Object.entries(parsed.accounts)) {
      if (!account || typeof account !== "object" || Array.isArray(account) ||
          typeof account.id !== "string" || !account.id ||
          typeof account.username !== "string" || !USERNAME_PATTERN.test(account.username) ||
          typeof account.salt !== "string" || !/^[a-f0-9]{32}$/i.test(account.salt) ||
          typeof account.passwordHash !== "string" || !/^[a-f0-9]{128}$/i.test(account.passwordHash) ||
          key !== account.username.toLowerCase() || accountIds.has(account.id)) {
        throw new Error("invalid_store");
      }
      accountIds.add(account.id);
      if (account.friends === undefined) account.friends = [];
      else if (!Array.isArray(account.friends)) throw new Error("invalid_store");
    }
    return parsed;
  }

  async function readDatabaseFile(path) {
    const details = await stat(path);
    if (!details.isFile()) throw new Error("invalid_store_file_type");
    if (details.size > maxDatabaseFileBytes) throw new Error("QUANTA account database exceeds the size limit");
    return normalizeDatabase(JSON.parse(await readFile(path, "utf8")));
  }

  async function ensureRoomTable() {
    if (!postgresPool) return;
    if (!roomTableReadyPromise) roomTableReadyPromise = (async () => {
      await ensureRoomTable();
    })();
    await roomTableReadyPromise;
  }

  async function load() {
    if (database) return database;
    if (postgresPool) {
      if (!databaseLoadPromise) databaseLoadPromise = (async () => {
        await postgresPool.query("CREATE TABLE IF NOT EXISTS quanta_state (id smallint PRIMARY KEY CHECK (id = 1), version integer NOT NULL, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
        postgresReady = true;
        const result = await postgresPool.query("SELECT data FROM quanta_state WHERE id = 1");
        if (result.rows[0]?.data) { database = normalizeDatabase(result.rows[0].data); return database; }
        let initial = { version: 1, accounts: {}, friendRequests: [], roomInvites: [], publishedWorlds: [], creatorProjects: [], worldReports: [], adminAuditLog: [] };
        try { initial = await readDatabaseFile(filePath); } catch (error) { if (error.code !== "ENOENT") throw error; }
        await postgresPool.query("INSERT INTO quanta_state (id, version, data) VALUES (1, 1, $1::jsonb) ON CONFLICT (id) DO NOTHING", [JSON.stringify(initial)]);
        const seeded = await postgresPool.query("SELECT data FROM quanta_state WHERE id = 1");
        database = normalizeDatabase(seeded.rows[0].data); return database;
      })();
      try { return await databaseLoadPromise; } finally { databaseLoadPromise = null; }
    }
    if (!databaseLoadPromise) {
      databaseLoadPromise = (async () => {
        try {
          database = await readDatabaseFile(filePath);
        } catch (primaryError) {
          // Never silently roll back a database written by a newer application.
          if (primaryError.code === "unsupported_store_version") throw primaryError;
          try {
            database = await readDatabaseFile(backupFilePath);
            await mkdir(dirname(filePath), { recursive: true });
            const recoveryTemp = filePath + "." + randomUUID() + ".recover";
            try {
              await copyFile(backupFilePath, recoveryTemp);
              await chmod(recoveryTemp, 0o600);
              await rename(recoveryTemp, filePath);
              // The rename is already visible. A directory-sync failure must not
              // report recovery as failed after the primary has been restored.
              await syncDatabaseDirectory().catch(() => {});
            } catch {
              await import("node:fs/promises").then(({ unlink }) => unlink(recoveryTemp).catch(() => {}));
              throw new Error("account_store_recovery_failed");
            }
          } catch (backupError) {
            if (backupError.code === "unsupported_store_version") throw backupError;
            if (primaryError.code === "ENOENT" && backupError.code === "ENOENT") {
              database = { version: 1, accounts: {}, friendRequests: [], roomInvites: [], publishedWorlds: [], creatorProjects: [], worldReports: [] };
            } else {
              throw primaryError;
            }
          }
        }
        return database;
      })();
    }
    try { return await databaseLoadPromise; }
    finally { databaseLoadPromise = null; }
  }

  async function syncDatabaseDirectory() {
    // On POSIX, syncing the containing directory makes completed rename operations
    // durable across a sudden power loss, not merely the file contents.
    if (process.platform === "win32") return;
    const directory = await open(dirname(filePath), "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }

  async function persist() {
    const snapshot = JSON.stringify(database);
    if (Buffer.byteLength(snapshot, "utf8") > maxDatabaseFileBytes) throw new Error("QUANTA account database exceeds the size limit");
    if (postgresPool) {
      writeQueue = writeQueue.catch(() => {}).then(async () => {
        if (!postgresReady) await load();
        await postgresPool.query("INSERT INTO quanta_state (id, version, data, updated_at) VALUES (1, 1, $1::jsonb, now()) ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, data = EXCLUDED.data, updated_at = now()", [snapshot]);
      });
      await writeQueue; return;
    }
    writeQueue = writeQueue.catch(() => {}).then(async () => {
      await mkdir(dirname(filePath), { recursive: true });
      const temporary = filePath + "." + randomUUID() + ".tmp";
      const backupTemporary = backupFilePath + "." + randomUUID() + ".tmp";
      try {
        let hasValidPrimary = false;
        try {
          await readDatabaseFile(filePath);
          hasValidPrimary = true;
        } catch (error) {
          if (error.code && error.code !== "ENOENT") throw error;
          // Do not replace a known-good backup with an invalid primary file.
        }
        if (hasValidPrimary) {
          await copyFile(filePath, backupTemporary);
          await chmod(backupTemporary, 0o600);
          await rename(backupTemporary, backupFilePath);
          await syncDatabaseDirectory();
        }
        const temporaryFile = await open(temporary, "wx", 0o600);
        try {
          await temporaryFile.writeFile(snapshot, "utf8");
          await temporaryFile.sync();
        } finally {
          await temporaryFile.close();
        }
        await rename(temporary, filePath);
        // Once the primary rename succeeds, the new snapshot is committed in
        // this process. Do not roll memory back because directory fsync failed.
        await syncDatabaseDirectory().catch(() => {});
      } catch (error) {
        await Promise.all([
          unlink(temporary).catch(() => {}),
          unlink(backupTemporary).catch(() => {})
        ]);
        throw error;
      }
    });
    await writeQueue;
  }

  async function persistWithRollback(rollback) {
    try {
      await persist();
    } catch (error) {
      rollback();
      throw error;
    }
  }

  function ensureSessionCapacity(now = clock()) {
    for (const [token, session] of sessions) {
      if (session.expiresAt <= now) sessions.delete(token);
    }
    if (sessions.size >= maxSessions) throw new AuthError("session_capacity", 503);
  }

  async function listAccountSessions(token) {
    const { account } = await authenticatedAccount(token);
    const now = clock();
    const active = [];
    for (const [sessionToken, session] of sessions) {
      if (session.expiresAt <= now) {
        sessions.delete(sessionToken);
        continue;
      }
      if (session.accountId !== account.id) continue;
      active.push({
        id: session.id || null,
        current: sessionToken === token,
        createdAt: new Date(session.createdAt || session.expiresAt - sessionTtlMs).toISOString(),
        expiresAt: new Date(session.expiresAt).toISOString()
      });
    }
    return active.sort((a, b) => Number(b.current) - Number(a.current) || a.createdAt.localeCompare(b.createdAt));
  }

  async function issueSession(account, now = clock()) {
    ensureSessionCapacity(now);
    const token = randomBytes(32).toString("base64url");
    sessions.set(token, { id: randomUUID(), accountId: account.id, createdAt: now, expiresAt: now + sessionTtlMs });
    return { token, username: account.username, expiresIn: sessionTtlMs / 1000 };
  }

  async function authenticatedAccount(token) {
    const session = sessions.get(token);
    if (!session || session.expiresAt <= clock()) {
      if (session) sessions.delete(token);
      throw new AuthError("unauthorized", 401);
    }
    const db = await load();
    const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
    if (!account || account.suspendedAt) throw new AuthError("unauthorized", 401);
    return { db, account };
  }

  function normalizeCreatorProject(project) {
    if (!project || typeof project !== "object" || Array.isArray(project) || !Array.isArray(project.objects) || project.objects.length > 120) throw new AuthError("invalid_creator_project");
    const name = typeof project.name === "string" ? project.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 36) : "";
    const description = typeof project.description === "string" ? project.description.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 180) : "";
    if (!name) throw new AuthError("invalid_world_name");
    let thumbnail = "";
    if (project.thumbnail !== undefined && project.thumbnail !== "") {
      if (typeof project.thumbnail !== "string" || project.thumbnail.length > 5000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(project.thumbnail)) throw new AuthError("invalid_world_thumbnail");
      thumbnail = project.thumbnail;
    }
    const allowedGenres = new Set(["Adventure", "Obby", "Racing", "Sandbox", "Social", "Puzzle", "Other"]);
    const genre = project.genre === undefined ? "Other" : project.genre;
    if (!allowedGenres.has(genre)) throw new AuthError("invalid_world_genre");
    const allowedTypes = new Set(["box", "sphere", "cylinder", "cone", "torus", "spawn", "checkpoint", "star", "key", "door", "goal", "hazard"]);
    const objects = project.objects.map((item) => {
      if (!item || !allowedTypes.has(item.type) || typeof item.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(item.color)) throw new AuthError("invalid_creator_object");
      if (![item.x, item.y, item.z, item.scale].every(Number.isFinite) || Math.abs(item.x) > 40 || item.y < 0 || item.y > 40 || Math.abs(item.z) > 40 || item.scale < .25 || item.scale > 8 || item.rotationY !== undefined && (!Number.isFinite(item.rotationY) || Math.abs(item.rotationY) > 360)) throw new AuthError("invalid_creator_object");
      return {
        type: item.type,
        name: typeof item.name === "string" ? item.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 28) : item.type,
        x: item.x, y: item.y, z: item.z, scale: item.scale, rotationY: Number(item.rotationY) || 0, color: item.color
      };
    });
    const atmosphere = normalizeAtmosphere(project.atmosphere);
    const encoded = JSON.stringify({ name, description, genre, thumbnail, atmosphere, objects });
    if (Buffer.byteLength(encoded, "utf8") > 30000) throw new AuthError("creator_project_too_large", 413);
    return { name, description, genre, thumbnail, atmosphere, objects };
  }

  return {
    async register(username, password) {
      return serializeAccountMutation(async () => {
      const db = await load();
      if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) throw new AuthError("invalid_username");
      if (typeof password !== "string" || password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) throw new AuthError("invalid_password");
      const key = username.toLowerCase();
      if (db.accounts[key] || pendingUsernames.has(key)) throw new AuthError("username_unavailable", 409);
      pendingUsernames.add(key);
      try {
        const salt = randomBytes(16);
        const derived = await scrypt(password, salt, 64);
        // Recheck after the async password hash so concurrent registrations cannot overwrite one another.
        if (db.accounts[key]) throw new AuthError("username_unavailable", 409);
        const sessionIssuedAt = clock();
        ensureSessionCapacity(sessionIssuedAt);
        const account = { id: randomUUID(), username, salt: salt.toString("hex"), passwordHash: derived.toString("hex"), createdAt: new Date(sessionIssuedAt).toISOString(), profile: null, friends: [] };
        const issued = await issueSession(account, sessionIssuedAt);
        db.accounts[key] = account;
        try {
          await persist();
        } catch (error) {
          delete db.accounts[key];
          sessions.delete(issued.token);
          throw error;
        }
        return issued;
      } finally {
        pendingUsernames.delete(key);
      }
      });
    },
    async deleteAccount(token, currentPassword) {
      return serializeAccountMutation(async () => {
        const session = sessions.get(token);
        const now = clock();
        if (!session || session.expiresAt <= now) {
          if (session) sessions.delete(token);
          throw new AuthError("unauthorized", 401);
        }
        if (typeof currentPassword !== "string" || currentPassword.length < 1 || currentPassword.length > PASSWORD_MAX) throw new AuthError("invalid_credentials", 401);
        const db = await load();
        const entry = Object.entries(db.accounts).find(([, item]) => item.id === session.accountId);
        if (!entry) throw new AuthError("unauthorized", 401);
        const [accountKey, account] = entry;
        if (adminNames.has(account.username.toLowerCase())) throw new AuthError("admin_account_protected", 403);
        const expected = Buffer.from(account.passwordHash, "hex");
        const actual = Buffer.from(await scrypt(currentPassword, Buffer.from(account.salt, "hex"), 64));
        if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new AuthError("invalid_credentials", 401);
        const previous = { account, friendRequests: db.friendRequests, roomInvites: db.roomInvites, creatorProjects: db.creatorProjects, publishedWorlds: db.publishedWorlds, worldReports: db.worldReports, friends: Object.values(db.accounts).map((item) => [item, item.friends]) };
        const ownedWorldIds = new Set((db.publishedWorlds || []).filter((world) => world.ownerId === account.id).map((world) => world.id));
        delete db.accounts[accountKey];
        for (const other of Object.values(db.accounts)) other.friends = (other.friends || []).filter((id) => id !== account.id);
        db.friendRequests = (db.friendRequests || []).filter((item) => item.fromId !== account.id && item.toId !== account.id);
        db.roomInvites = (db.roomInvites || []).filter((item) => item.fromId !== account.id && item.toId !== account.id);
        db.creatorProjects = (db.creatorProjects || []).filter((item) => item.ownerId !== account.id);
        db.publishedWorlds = (db.publishedWorlds || []).filter((item) => item.ownerId !== account.id);
        db.worldReports = (db.worldReports || []).filter((item) => item.reporterId !== account.id && !ownedWorldIds.has(item.worldId));
        try { await persist(); } catch (error) {
          db.accounts[accountKey] = previous.account;
          db.friendRequests = previous.friendRequests; db.roomInvites = previous.roomInvites;
          db.creatorProjects = previous.creatorProjects; db.publishedWorlds = previous.publishedWorlds; db.worldReports = previous.worldReports;
          for (const [other, friends] of previous.friends) other.friends = friends;
          throw error;
        }
        let sessionsRevoked = 0;
        for (const [sessionToken, activeSession] of sessions) if (activeSession.accountId === account.id) { sessions.delete(sessionToken); sessionsRevoked += 1; }
        return { deleted: true, sessionsRevoked };
      });
    },
    async changePassword(token, currentPassword, newPassword) {
      return serializeAccountMutation(async () => {
        const session = sessions.get(token);
        const now = clock();
        if (!session || session.expiresAt <= now) {
          if (session) sessions.delete(token);
          throw new AuthError("unauthorized", 401);
        }
        if (typeof currentPassword !== "string" || currentPassword.length < 1 || currentPassword.length > PASSWORD_MAX) {
          throw new AuthError("invalid_credentials", 401);
        }
        if (typeof newPassword !== "string" || newPassword.length < PASSWORD_MIN || newPassword.length > PASSWORD_MAX) {
          throw new AuthError("invalid_password");
        }
        const db = await load();
        const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
        if (!account) throw new AuthError("unauthorized", 401);
        const expected = Buffer.from(account.passwordHash, "hex");
        const actual = Buffer.from(await scrypt(currentPassword, Buffer.from(account.salt, "hex"), 64));
        if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
          throw new AuthError("invalid_credentials", 401);
        }
        const previousSalt = account.salt;
        const previousPasswordHash = account.passwordHash;
        const salt = randomBytes(16);
        const derived = await scrypt(newPassword, salt, 64);
        account.salt = salt.toString("hex");
        account.passwordHash = derived.toString("hex");
        try {
          await persist();
        } catch (error) {
          account.salt = previousSalt;
          account.passwordHash = previousPasswordHash;
          throw error;
        }
        for (const [sessionToken, activeSession] of sessions) {
          if (activeSession.accountId === account.id) sessions.delete(sessionToken);
        }
        return { changed: true, sessionsRevoked: true };
      });
    },
    async login(username, password) {
      const db = await load();
      const key = typeof username === "string" ? username.toLowerCase() : "";
      const account = db.accounts[key];
      if (typeof password !== "string" || password.length < 1 || password.length > PASSWORD_MAX) {
        throw new AuthError("invalid_credentials", 401);
      }
      if (!account) {
        // Perform the same password-hash work for unknown usernames so the
        // response path does not reveal whether an account exists.
        await scrypt(password, Buffer.alloc(16), 64);
        throw new AuthError("invalid_credentials", 401);
      }
      const expected = Buffer.from(account.passwordHash, "hex");
      const actual = Buffer.from(await scrypt(password, Buffer.from(account.salt, "hex"), 64));
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new AuthError("invalid_credentials", 401);
      if (account.suspendedAt) throw new AuthError("account_suspended", 403);
      return issueSession(account, clock());
    },
    async getAccount(token) {
      const session = sessions.get(token);
      if (!session) return null;
      if (session.expiresAt <= clock()) { sessions.delete(token); return null; }
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      return account && !account.suspendedAt ? { id: account.id, username: account.username } : null;
    },
    async exportAccountData(token) {
      const { db, account } = await authenticatedAccount(token);
      const users = new Map(Object.values(db.accounts).map((item) => [item.id, item]));
      const safeUser = (id) => {
        const user = users.get(id);
        return user ? { id: user.id, username: user.username } : null;
      };
      const clone = (value) => value === undefined ? null : JSON.parse(JSON.stringify(value));
      return {
        schemaVersion: 1,
        exportedAt: new Date(clock()).toISOString(),
        account: {
          id: account.id, username: account.username, createdAt: account.createdAt || null,
          profile: clone(account.profile), profileUpdatedAt: account.profileUpdatedAt || null
        },
        social: {
          friends: (account.friends || []).map(safeUser).filter(Boolean),
          incomingFriendRequests: (db.friendRequests || []).filter((item) => item.toId === account.id)
            .map((item) => ({ id: item.id, from: safeUser(item.fromId), createdAt: item.createdAt })).filter((item) => item.from),
          outgoingFriendRequests: (db.friendRequests || []).filter((item) => item.fromId === account.id)
            .map((item) => ({ id: item.id, to: safeUser(item.toId), createdAt: item.createdAt })).filter((item) => item.to),
          roomInvites: (db.roomInvites || []).filter((item) => item.fromId === account.id || item.toId === account.id)
            .map((item) => ({ id: item.id, room: item.room, from: safeUser(item.fromId), to: safeUser(item.toId),
              createdAt: item.createdAt, expiresAt: item.expiresAt, acceptedAt: item.acceptedAt || null, revokedAt: item.revokedAt || null }))
        },
        creatorProjects: (db.creatorProjects || []).filter((item) => item.ownerId === account.id).map(clone),
        publishedWorlds: (db.publishedWorlds || []).filter((item) => item.ownerId === account.id).map(clone),
        submittedWorldReports: (db.worldReports || []).filter((item) => item.reporterId === account.id).map(clone)
      };
    },
    async getProfile(token) {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= clock()) { if (session) sessions.delete(token); return null; }
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      return account && !account.suspendedAt ? account.profile : null;
    },
    async saveProfile(token, profile) {
      return serializeAccountMutation(async () => {
        const now = clock();
        const session = sessions.get(token);
        if (!session || session.expiresAt <= now) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
        if (!profile || typeof profile !== "object" || Array.isArray(profile)) throw new AuthError("invalid_profile");
        const encoded = JSON.stringify(profile);
        if (Buffer.byteLength(encoded, "utf8") > 32768) throw new AuthError("profile_too_large", 413);
        const db = await load();
        const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
        if (!account) throw new AuthError("unauthorized", 401);
        const previousProfile = account.profile;
        const previousProfileUpdatedAt = account.profileUpdatedAt;
        account.profile = JSON.parse(encoded);
        account.profileUpdatedAt = new Date(now).toISOString();
        try {
          await persist();
        } catch (error) {
          if (previousProfile === undefined) delete account.profile;
          else account.profile = previousProfile;
          if (previousProfileUpdatedAt === undefined) delete account.profileUpdatedAt;
          else account.profileUpdatedAt = previousProfileUpdatedAt;
          throw error;
        }
        return account.profile;
      });
    },
    async listFriends(token) {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= clock()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      if (!account) throw new AuthError("unauthorized", 401);
      const byId = new Map(Object.values(db.accounts).map((item) => [item.id, item]));
      const safeUser = (id) => { const user = byId.get(id); return user ? { id: user.id, username: user.username } : null; };
      return {
        friends: account.friends.map(safeUser).filter(Boolean),
        incoming: db.friendRequests.filter((item) => item.toId === account.id).map((item) => ({ id: item.id, from: safeUser(item.fromId), createdAt: item.createdAt })).filter((item) => item.from),
        outgoing: db.friendRequests.filter((item) => item.fromId === account.id).map((item) => ({ id: item.id, to: safeUser(item.toId), createdAt: item.createdAt })).filter((item) => item.to)
      };
    },
    async requestFriend(token, username) {
      return serializeAccountMutation(async () => {
      const now = clock();
      const session = sessions.get(token);
      if (!session || session.expiresAt <= now) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) throw new AuthError("invalid_username");
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      const target = db.accounts[username.toLowerCase()];
      if (!account || !target) throw new AuthError("friend_not_found", 404);
      if (target.id === account.id) throw new AuthError("cannot_friend_self", 400);
      if (!Array.isArray(account.friends)) account.friends = [];
      if (!Array.isArray(target.friends)) target.friends = [];
      if (account.friends.length >= MAX_FRIENDS_PER_ACCOUNT || target.friends.length >= MAX_FRIENDS_PER_ACCOUNT) throw new AuthError("friend_list_full", 409);
      if (account.friends.includes(target.id)) throw new AuthError("already_friends", 409);
      const existing = db.friendRequests.find((item) => (item.fromId === account.id && item.toId === target.id) || (item.fromId === target.id && item.toId === account.id));
      if (existing) throw new AuthError("friend_request_exists", 409);
      const accountPending = db.friendRequests.filter((item) => item.fromId === account.id || item.toId === account.id).length;
      const targetPending = db.friendRequests.filter((item) => item.fromId === target.id || item.toId === target.id).length;
      if (accountPending >= MAX_PENDING_FRIEND_REQUESTS_PER_ACCOUNT || targetPending >= MAX_PENDING_FRIEND_REQUESTS_PER_ACCOUNT) throw new AuthError("friend_request_limit", 429);
      if (db.friendRequests.length >= MAX_PENDING_FRIEND_REQUESTS_TOTAL) throw new AuthError("friend_request_storage_full", 503);
      const request = { id: randomUUID(), fromId: account.id, toId: target.id, createdAt: new Date(now).toISOString() };
      db.friendRequests.push(request);
      await persistWithRollback(() => {
        db.friendRequests = db.friendRequests.filter((item) => item.id !== request.id);
      });
      return { id: request.id, to: { id: target.id, username: target.username }, createdAt: request.createdAt };
    
      });
    },
    async respondFriendRequest(token, requestId, accept) {
      return serializeAccountMutation(async () => {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= clock()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof requestId !== "string" || typeof accept !== "boolean") throw new AuthError("invalid_friend_response");
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      const index = db.friendRequests.findIndex((item) => item.id === requestId && item.toId === session.accountId);
      if (!account) throw new AuthError("unauthorized", 401);
      if (index < 0) throw new AuthError("friend_request_not_found", 404);
      const request = db.friendRequests[index];
      const sender = Object.values(db.accounts).find((item) => item.id === request.fromId);
      if (accept && sender) {
        if (!Array.isArray(account.friends)) account.friends = [];
        if (!Array.isArray(sender.friends)) sender.friends = [];
        if ((!account.friends.includes(sender.id) && account.friends.length >= MAX_FRIENDS_PER_ACCOUNT) ||
            (!sender.friends.includes(account.id) && sender.friends.length >= MAX_FRIENDS_PER_ACCOUNT)) {
          throw new AuthError("friend_list_full", 409);
        }
      }
      const previousAccountFriends = [...(account.friends || [])];
      const previousSenderFriends = sender ? [...(sender.friends || [])] : null;
      db.friendRequests.splice(index, 1);
      if (accept && sender) {
        if (!account.friends.includes(sender.id)) account.friends.push(sender.id);
        if (!sender.friends.includes(account.id)) sender.friends.push(account.id);
      }
      await persistWithRollback(() => {
        db.friendRequests.splice(index, 0, request);
        account.friends = previousAccountFriends;
        if (sender) sender.friends = previousSenderFriends;
      });
      return { accepted: accept, username: sender?.username || null };
    
      });
    },
    async cancelFriendRequest(token, requestId) {
      return serializeAccountMutation(async () => {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= clock()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof requestId !== "string") throw new AuthError("invalid_friend_request");
      const db = await load();
      const index = db.friendRequests.findIndex((item) => item.id === requestId && item.fromId === session.accountId);
      if (index < 0) throw new AuthError("friend_request_not_found", 404);
      const [request] = db.friendRequests.splice(index, 1);
      await persistWithRollback(() => {
        db.friendRequests.splice(index, 0, request);
      });
      return { cancelled: true };
    
      });
    },
    async createRoomInvite(token, friendId, room) {
      return serializeAccountMutation(async () => {
      const now = clock();
      const session = sessions.get(token);
      if (!session || session.expiresAt <= now) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof friendId !== "string" || typeof room !== "string" || !/^[a-z0-9][a-z0-9-]{2,23}$/.test(room)) throw new AuthError("invalid_room_invite");
      const db = await load();
      const sender = Object.values(db.accounts).find((item) => item.id === session.accountId);
      const recipient = Object.values(db.accounts).find((item) => item.id === friendId);
      if (!sender || !recipient || !sender.friends?.includes(recipient.id) || !recipient.friends?.includes(sender.id)) throw new AuthError("friend_not_found", 404);
      const roomInvites = db.roomInvites.filter((item) => item.room === room);
      if (roomInvites.length && roomInvites.some((item) => item.fromId !== sender.id)) throw new AuthError("room_unavailable", 409);
      const duplicate = db.roomInvites.find((item) => item.room === room && item.fromId === sender.id && item.toId === recipient.id && !item.revokedAt && (!!item.acceptedAt || Number(item.expiresAt) > now));
      if (duplicate) throw new AuthError("room_invite_exists", 409);
      if (db.roomInvites.filter((item) => item.room === room && item.fromId === sender.id && !item.revokedAt && (!!item.acceptedAt || Number(item.expiresAt) > now)).length >= 15) throw new AuthError("room_player_limit", 409);
      if (db.roomInvites.filter((item) => item.fromId === sender.id && !item.revokedAt && (!!item.acceptedAt || Number(item.expiresAt) > now)).length >= 50) throw new AuthError("room_invite_limit", 429);
      if (db.roomInvites.length >= 10000) throw new AuthError("room_invite_storage_full", 503);
      const invite = { id: randomUUID(), room, fromId: sender.id, toId: recipient.id, createdAt: new Date(now).toISOString(), expiresAt: now + 24 * 60 * 60 * 1000, acceptedAt: null };
      db.roomInvites.push(invite);
      await persistWithRollback(() => {
        db.roomInvites = db.roomInvites.filter((item) => item.id !== invite.id);
      });
      return { id: invite.id, room, to: { id: recipient.id, username: recipient.username }, expiresAt: invite.expiresAt };
    
      });
    },
    async listRoomInvites(token) {
      const now = clock();
      const session = sessions.get(token);
      if (!session || session.expiresAt <= now) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      const db = await load();
      const users = new Map(Object.values(db.accounts).map((item) => [item.id, item]));
      const safeUser = (id) => { const item = users.get(id); return item ? { id: item.id, username: item.username } : null; };
      const active = db.roomInvites.filter((item) => !item.revokedAt && (Number(item.expiresAt) > now || !!item.acceptedAt));
      return {
        incoming: active.filter((item) => item.toId === session.accountId).map((item) => ({ id: item.id, from: safeUser(item.fromId), accepted: !!item.acceptedAt, createdAt: item.createdAt, expiresAt: item.expiresAt })).filter((item) => item.from),
        outgoing: db.roomInvites.filter((item) => item.fromId === session.accountId).map((item) => ({ id: item.id, room: item.room, to: safeUser(item.toId), accepted: !!item.acceptedAt, expired: !item.acceptedAt && Number(item.expiresAt) <= now, revoked: !!item.revokedAt, expiresAt: item.expiresAt })).filter((item) => item.to)
      };
    },
    async acceptRoomInvite(token, inviteId) {
      return serializeAccountMutation(async () => {
      const now = clock();
      const session = sessions.get(token);
      if (!session || session.expiresAt <= now) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof inviteId !== "string") throw new AuthError("invalid_room_invite");
      const db = await load();
      const invite = db.roomInvites.find((item) => item.id === inviteId && item.toId === session.accountId && !item.revokedAt && (!!item.acceptedAt || Number(item.expiresAt) > now));
      if (!invite) throw new AuthError("room_invite_not_found", 404);
      const sender = Object.values(db.accounts).find((item) => item.id === invite.fromId);
      const recipient = Object.values(db.accounts).find((item) => item.id === invite.toId);
      if (!sender?.friends?.includes(invite.toId) || !recipient?.friends?.includes(invite.fromId)) throw new AuthError("friend_not_found", 404);
      const previousAcceptedAt = invite.acceptedAt;
      invite.acceptedAt = invite.acceptedAt || new Date(now).toISOString();
      await persistWithRollback(() => {
        invite.acceptedAt = previousAcceptedAt;
      });
      const match = /-w([0-7])$/.exec(invite.room);
      return { room: invite.room, world: match ? Number(match[1]) : 0, inviter: sender.username };
    
      });
    },
    async cancelRoomInvite(token, inviteId) {
      return serializeAccountMutation(async () => {
      const now = clock();
      const session = sessions.get(token);
      if (!session || session.expiresAt <= now) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof inviteId !== "string") throw new AuthError("invalid_room_invite");
      const db = await load();
      const invite = db.roomInvites.find((item) => item.id === inviteId && item.fromId === session.accountId && !item.revokedAt);
      if (!invite) throw new AuthError("room_invite_not_found", 404);
      const previousRevokedAt = invite.revokedAt;
      invite.revokedAt = new Date(now).toISOString();
      await persistWithRollback(() => {
        if (previousRevokedAt === undefined) delete invite.revokedAt;
        else invite.revokedAt = previousRevokedAt;
      });
      return { cancelled: true };
    
      });
    },
    async authorizeRoomJoin(token, room) {
      const db = await load(), now = clock();
      const invites = db.roomInvites.filter((item) => item.room === room);
      if (!invites.length) return { private: false, allowed: true };
      const session = sessions.get(token);
      if (!session || session.expiresAt <= now) { if (session) sessions.delete(token); return { private: true, allowed: false }; }
      const account = session.accountId, ownerId = invites[0].fromId;
      if (account === ownerId) return { private: true, allowed: true };
      const membership = invites.some((item) => item.fromId === ownerId && item.toId === account && !item.revokedAt && !!item.acceptedAt);
      return { private: true, allowed: membership };
    },
    async removeFriend(token, friendId) {
      return serializeAccountMutation(async () => {
        const now = clock();
        const session = sessions.get(token);
        if (!session || session.expiresAt <= now) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
        const db = await load();
        const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
        const friend = Object.values(db.accounts).find((item) => item.id === friendId);
        if (!account || !friend || !account.friends?.includes(friend.id)) throw new AuthError("friend_not_found", 404);
        const previousAccountFriends = [...account.friends];
        const previousFriendFriends = [...(friend.friends || [])];
        const previousInviteRevocations = db.roomInvites
          .filter((item) => (item.fromId === account.id && item.toId === friend.id) || (item.fromId === friend.id && item.toId === account.id))
          .map((item) => ({ item, revokedAt: item.revokedAt }));
        account.friends = account.friends.filter((id) => id !== friend.id);
        friend.friends = (friend.friends || []).filter((id) => id !== account.id);
        db.roomInvites.forEach((item) => {
          if ((item.fromId === account.id && item.toId === friend.id) || (item.fromId === friend.id && item.toId === account.id)) {
            item.revokedAt = item.revokedAt || new Date(now).toISOString();
          }
        });
        await persistWithRollback(() => {
          account.friends = previousAccountFriends;
          friend.friends = previousFriendFriends;
          previousInviteRevocations.forEach(({ item, revokedAt }) => {
            if (revokedAt === undefined) delete item.revokedAt;
            else item.revokedAt = revokedAt;
          });
        });
        return { removed: true };
      });
    },
    async listCreatorProjects(token) {
      const { db, account } = await authenticatedAccount(token);
      if (!Array.isArray(db.creatorProjects)) db.creatorProjects = [];
      return db.creatorProjects.filter((project) => project.ownerId === account.id)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 30)
        .map((project) => ({
          id: project.id, name: project.name, description: project.description, genre: project.genre,
          objectCount: project.objects.length, thumbnail: project.thumbnail || "", revision: Number.isInteger(project.revision) && project.revision > 0 ? project.revision : 1, updatedAt: project.updatedAt
        }));
    },
    async getCreatorProject(token, projectId) {
      if (typeof projectId !== "string" || !/^[0-9a-f-]{36}$/i.test(projectId)) throw new AuthError("creator_project_not_found", 404);
      const { db, account } = await authenticatedAccount(token);
      const project = (db.creatorProjects || []).find((item) => item.id === projectId && item.ownerId === account.id);
      if (!project) throw new AuthError("creator_project_not_found", 404);
      return {
        id: project.id, name: project.name, description: project.description, genre: project.genre,
        thumbnail: project.thumbnail || "", atmosphere: normalizeAtmosphere(project.atmosphere), objects: project.objects,
        revision: Number.isInteger(project.revision) && project.revision > 0 ? project.revision : 1, updatedAt: project.updatedAt
      };
    },
    async saveCreatorProject(token, projectData) {
      return serializeAccountMutation(async () => {
      const { db, account } = await authenticatedAccount(token);
      const cleanProject = normalizeCreatorProject(projectData);
      if (!Array.isArray(db.creatorProjects)) db.creatorProjects = [];
      const existing = typeof projectData.id === "string"
        ? db.creatorProjects.find((item) => item.id === projectData.id && item.ownerId === account.id)
        : null;
      if (typeof projectData.id === "string" && !existing &&
          db.creatorProjects.some((item) => item.id === projectData.id)) {
        throw new AuthError("creator_project_not_found", 404);
      }
      const currentRevision = existing ? (Number.isInteger(existing.revision) && existing.revision > 0 ? existing.revision : 1) : 0;
      if (existing && (!Number.isInteger(projectData.revision) || projectData.revision !== currentRevision)) throw new AuthError("creator_draft_conflict", 409);
      if (!existing && db.creatorProjects.filter((item) => item.ownerId === account.id).length >= 30) throw new AuthError("creator_draft_limit", 409);
      if (!existing && db.creatorProjects.length >= 5000) throw new AuthError("creator_draft_storage_full", 503);
      const now = new Date(clock()).toISOString();
      const draft = existing || { id: randomUUID(), ownerId: account.id, createdAt: now };
      const previousDraft = existing ? JSON.parse(JSON.stringify(existing)) : null;
      const revision = existing ? currentRevision + 1 : 1;
      Object.assign(draft, cleanProject, { ownerName: account.username, revision, updatedAt: now });
      if (!existing) db.creatorProjects.push(draft);
      try {
        await persist();
      } catch (error) {
        if (existing) {
          const currentIndex = db.creatorProjects.findIndex((item) => item.id === draft.id && item.ownerId === account.id);
          if (currentIndex >= 0 && db.creatorProjects[currentIndex].revision === revision) {
            db.creatorProjects[currentIndex] = previousDraft;
          }
        } else {
          db.creatorProjects = db.creatorProjects.filter((item) => item.id !== draft.id);
        }
        throw error;
      }
      return {
        id: draft.id, name: draft.name, description: draft.description, genre: draft.genre,
        objectCount: draft.objects.length, thumbnail: draft.thumbnail || "", revision: draft.revision, updatedAt: draft.updatedAt
      };
    
      });
    },
    async deleteCreatorProject(token, projectId) {
      return serializeAccountMutation(async () => {
      const { db, account } = await authenticatedAccount(token);
      if (typeof projectId !== "string") throw new AuthError("creator_project_not_found", 404);
      const index = (db.creatorProjects || []).findIndex((item) => item.id === projectId && item.ownerId === account.id);
      if (index < 0) throw new AuthError("creator_project_not_found", 404);
      const [deletedDraft] = db.creatorProjects.splice(index, 1);
      await persistWithRollback(() => {
        db.creatorProjects.splice(Math.min(index, db.creatorProjects.length), 0, deletedDraft);
      });
      return { deleted: true };
    
      });
    },
    async listPublishedWorlds() {
      const db = await load();
      if (!Array.isArray(db.publishedWorlds)) db.publishedWorlds = [];
      return db.publishedWorlds.filter((world) => !world?.hiddenAt).slice().sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 100).map((world) => ({
        id: world.id, name: world.name, description: world.description, ownerName: world.ownerName,
        genre: world.genre || "Other", objectCount: Array.isArray(world.objects) ? world.objects.length : 0, thumbnail: world.thumbnail || "", revision: Number.isInteger(world.revision) && world.revision > 0 ? world.revision : 1, publishedAt: world.publishedAt, updatedAt: world.updatedAt
      }));
    },
    async listCreatorPublishedWorlds(token) {
      const { db, account } = await authenticatedAccount(token);
      if (!Array.isArray(db.publishedWorlds)) db.publishedWorlds = [];
      return db.publishedWorlds
        .filter((world) => world && world.ownerId === account.id)
        .slice()
        .sort((a, b) => {
          const aTime = Date.parse(a.updatedAt || a.publishedAt || "") || 0;
          const bTime = Date.parse(b.updatedAt || b.publishedAt || "") || 0;
          return bTime - aTime;
        })
        .map((world) => ({
          id: world.id, name: world.name, description: world.description, ownerName: world.ownerName,
          genre: world.genre || "Other", objectCount: Array.isArray(world.objects) ? world.objects.length : 0,
          thumbnail: world.thumbnail || "", revision: Number.isInteger(world.revision) && world.revision > 0 ? world.revision : 1,
          publishedAt: world.publishedAt, updatedAt: world.updatedAt
        }));
    },
    async listPublishedWorldRevisions(token, worldId) {
      const { db, account } = await authenticatedAccount(token);
      if (typeof worldId !== "string" || !/^[0-9a-f-]{36}$/i.test(worldId)) throw new AuthError("world_not_found", 404);
      const world = (db.publishedWorlds || []).find((item) => item.id === worldId && item.ownerId === account.id);
      if (!world) throw new AuthError("world_not_found", 404);
      const currentRevision = Number.isInteger(world.revision) && world.revision > 0 ? world.revision : 1;
      const versions = [
        snapshotPublishedWorld(world, clock),
        ...(Array.isArray(world.revisionHistory) ? world.revisionHistory : [])
      ];
      return versions
        .filter((version) => version && Number.isInteger(version.revision) && version.revision > 0)
        .sort((a, b) => b.revision - a.revision)
        .slice(0, MAX_PUBLISHED_WORLD_REVISIONS + 1)
        .map((version) => summarizePublishedWorldRevision(version, currentRevision));
    },
    async restorePublishedWorldRevision(token, worldId, targetRevision, expectedRevision) {
      return serializeAccountMutation(async () => {
      const { db, account } = await authenticatedAccount(token);
      if (typeof worldId !== "string" || !/^[0-9a-f-]{36}$/i.test(worldId)) throw new AuthError("world_not_found", 404);
      if (!Number.isInteger(targetRevision) || targetRevision < 1 || !Number.isInteger(expectedRevision) || expectedRevision < 1) {
        throw new AuthError("invalid_world_revision");
      }
      const world = (db.publishedWorlds || []).find((item) => item.id === worldId && item.ownerId === account.id);
      if (!world) throw new AuthError("world_not_found", 404);
      const currentRevision = Number.isInteger(world.revision) && world.revision > 0 ? world.revision : 1;
      if (expectedRevision !== currentRevision) throw new AuthError("world_publish_conflict", 409);
      if (targetRevision === currentRevision) throw new AuthError("world_revision_current", 409);
      const history = Array.isArray(world.revisionHistory) ? world.revisionHistory : [];
      const target = history.find((version) => version && version.revision === targetRevision);
      if (!target) throw new AuthError("world_revision_not_found", 404);

      const previousWorld = JSON.parse(JSON.stringify(world));
      const now = new Date(clock()).toISOString();
      const nextHistory = [snapshotPublishedWorld(world, clock), ...history]
        .filter((version, index, list) => list.findIndex((item) => item.revision === version.revision) === index)
        .sort((a, b) => b.revision - a.revision)
        .slice(0, MAX_PUBLISHED_WORLD_REVISIONS);
      world.revisionHistory = nextHistory;
      Object.assign(world, {
        name: target.name,
        description: target.description || "",
        genre: target.genre || "Other",
        thumbnail: target.thumbnail || "",
        atmosphere: normalizeAtmosphere(target.atmosphere),
        objects: JSON.parse(JSON.stringify(Array.isArray(target.objects) ? target.objects : [])),
        ownerName: account.username,
        revision: currentRevision + 1,
        updatedAt: now
      });
      await persistWithRollback(() => {
        Object.assign(world, previousWorld);
      });
      return {
        id: world.id, name: world.name, description: world.description, ownerName: world.ownerName,
        genre: world.genre || "Other", objectCount: world.objects.length, thumbnail: world.thumbnail || "",
        revision: world.revision, publishedAt: world.publishedAt, updatedAt: world.updatedAt
      };
    
      });
    },
    async getPublishedWorld(worldId) {
      if (typeof worldId !== "string" || !/^[0-9a-f-]{36}$/i.test(worldId)) throw new AuthError("world_not_found", 404);
      const db = await load();
      const world = (db.publishedWorlds || []).find((item) => item.id === worldId);
      if (!world || world.hiddenAt) throw new AuthError("world_not_found", 404);
      return { id: world.id, name: world.name, description: world.description, ownerName: world.ownerName, genre: world.genre || "Other", objects: world.objects, thumbnail: world.thumbnail || "", atmosphere: normalizeAtmosphere(world.atmosphere), revision: Number.isInteger(world.revision) && world.revision > 0 ? world.revision : 1, publishedAt: world.publishedAt, updatedAt: world.updatedAt };
    },
    async publishWorld(token, project) {
      return serializeAccountMutation(async () => {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= clock()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      if (!account) throw new AuthError("unauthorized", 401);
      const cleanProject = normalizeCreatorProject(project);
      const { name, description, genre, thumbnail, atmosphere, objects } = cleanProject;
      if (!Array.isArray(db.publishedWorlds)) db.publishedWorlds = [];
      const existing = typeof project.id === "string" ? db.publishedWorlds.find((item) => item.id === project.id && item.ownerId === account.id) : null;
      const currentRevision = existing ? (Number.isInteger(existing.revision) && existing.revision > 0 ? existing.revision : 1) : 0;
      if (existing && (!Number.isInteger(project.revision) || project.revision !== currentRevision)) throw new AuthError("world_publish_conflict", 409);
      if (!existing && db.publishedWorlds.filter((item) => item.ownerId === account.id).length >= 5) throw new AuthError("creator_publish_limit", 409);
      if (!existing && db.publishedWorlds.length >= 500) throw new AuthError("world_catalog_full", 503);
      const now = new Date(clock()).toISOString();
      const world = existing || { id: randomUUID(), ownerId: account.id, ownerName: account.username, publishedAt: now };
      const revision = existing ? currentRevision + 1 : 1;
      const previousWorld = existing ? JSON.parse(JSON.stringify(existing)) : null;
      if (existing) {
        const history = Array.isArray(existing.revisionHistory) ? existing.revisionHistory : [];
        existing.revisionHistory = [snapshotPublishedWorld(existing, clock), ...history]
          .filter((version, index, list) => list.findIndex((item) => item.revision === version.revision) === index)
          .sort((a, b) => b.revision - a.revision)
          .slice(0, MAX_PUBLISHED_WORLD_REVISIONS);
      }
      Object.assign(world, { name, description, genre, thumbnail, atmosphere, objects, ownerName: account.username, revision, updatedAt: now });
      if (!existing) db.publishedWorlds.push(world);
      await persistWithRollback(() => {
        if (existing) {
          const currentIndex = db.publishedWorlds.findIndex((item) => item.id === world.id && item.ownerId === account.id);
          if (currentIndex >= 0 && db.publishedWorlds[currentIndex].revision === revision) {
            db.publishedWorlds[currentIndex] = previousWorld;
          }
        } else {
          db.publishedWorlds = db.publishedWorlds.filter((item) => item.id !== world.id);
        }
      });
      return { id: world.id, name: world.name, description: world.description, ownerName: world.ownerName, genre: world.genre || "Other", objectCount: world.objects.length, thumbnail: world.thumbnail || "", revision: Number.isInteger(world.revision) && world.revision > 0 ? world.revision : 1, publishedAt: world.publishedAt, updatedAt: world.updatedAt };
    
      });
    },
    async reportPublishedWorld(token, worldId, reason, note = "") {
      return serializeAccountMutation(async () => {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= clock()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof worldId !== "string" || !/^[0-9a-f-]{36}$/i.test(worldId)) throw new AuthError("world_not_found", 404);
      const allowedReasons = new Set(["inappropriate", "harassment", "misleading", "broken", "other"]);
      if (!allowedReasons.has(reason)) throw new AuthError("invalid_world_report_reason");
      if (typeof note !== "string") throw new AuthError("invalid_world_report_note");
      const cleanNote = note.replace(/[\u0000-\u001f\u007f]/g, "").trim();
      if (cleanNote.length > 240) throw new AuthError("invalid_world_report_note");
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      if (!account) throw new AuthError("unauthorized", 401);
      const world = (db.publishedWorlds || []).find((item) => item.id === worldId);
      if (!world) throw new AuthError("world_not_found", 404);
      if (world.ownerId === account.id) throw new AuthError("world_owner_cannot_report", 403);
      if (!Array.isArray(db.worldReports)) db.worldReports = [];
      const now = clock();
      const retentionCutoff = now - 180 * 24 * 60 * 60 * 1000;
      db.worldReports = db.worldReports.filter((item) => Date.parse(item.createdAt) >= retentionCutoff);
      if (db.worldReports.some((item) => item.worldId === worldId && item.reporterId === account.id)) throw new AuthError("world_already_reported", 409);
      const recentReports = db.worldReports.filter((item) => item.reporterId === account.id && Date.parse(item.createdAt) > now - 24 * 60 * 60 * 1000);
      if (recentReports.length >= 10) throw new AuthError("world_report_limit", 429);
      if (db.worldReports.length >= 10000) throw new AuthError("world_report_storage_full", 503);
      const report = {
        id: randomUUID(),
        worldId,
        worldName: world.name,
        reporterId: account.id,
        reason,
        note: cleanNote,
        createdAt: new Date(now).toISOString()
      };
      db.worldReports.push(report);
      await persistWithRollback(() => {
        db.worldReports = db.worldReports.filter((item) => item.id !== report.id);
      });
      return { id: report.id, worldId, worldName: world.name, status: "received", createdAt: report.createdAt };
    
      });
    },
    async listModerationReports(token) {
      const { db, account } = await authenticatedAccount(token);
      requireModerator(account);
      const users = new Map(Object.values(db.accounts).map((item) => [item.id, item.username]));
      const worlds = new Map((db.publishedWorlds || []).map((world) => [world.id, world]));
      return (db.worldReports || [])
        .filter((report) => report && typeof report.id === "string" && typeof report.worldId === "string")
        .slice()
        .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
        .slice(0, 200)
        .map((report) => {
          const world = worlds.get(report.worldId);
          return {
            id: report.id,
            worldId: report.worldId,
            worldName: report.worldName || world?.name || "Unknown world",
            reporterName: users.get(report.reporterId) || "Unknown user",
            reason: report.reason,
            note: report.note || "",
            createdAt: report.createdAt,
            status: report.status || "open",
            action: report.action || null,
            reviewedAt: report.reviewedAt || null,
            reviewedBy: report.reviewedBy || null,
            worldHidden: !!world?.hiddenAt
          };
        });
    },
    async moderateWorldReport(token, reportId, action) {
      return serializeAccountMutation(async () => {
        const { db, account } = await authenticatedAccount(token);
        requireModerator(account);
        if (typeof reportId !== "string" || !/^[0-9a-f-]{36}$/i.test(reportId)) throw new AuthError("world_report_not_found", 404);
        const allowedActions = new Set(["dismiss", "hide_world", "restore_world", "reopen"]);
        if (!allowedActions.has(action)) throw new AuthError("invalid_moderation_action");
        const reports = Array.isArray(db.worldReports) ? db.worldReports : [];
        const reportIndex = reports.findIndex((item) => item?.id === reportId);
        if (reportIndex < 0) throw new AuthError("world_report_not_found", 404);
        const report = reports[reportIndex];
        const world = (db.publishedWorlds || []).find((item) => item?.id === report.worldId);
        if ((action === "hide_world" || action === "restore_world") && !world) throw new AuthError("world_not_found", 404);
        if (action === "restore_world" && !world.hiddenAt) throw new AuthError("world_not_hidden", 409);

        const previousReport = JSON.parse(JSON.stringify(report));
        const previousHiddenAt = world?.hiddenAt;
        const previousHiddenBy = world?.hiddenBy;
        const previousAuditLog = [...(db.adminAuditLog || [])];
        const now = new Date(clock()).toISOString();
        if (action === "hide_world") {
          world.hiddenAt = now;
          world.hiddenBy = account.username;
          report.status = "actioned";
        } else if (action === "restore_world") {
          delete world.hiddenAt;
          delete world.hiddenBy;
          report.status = "actioned";
        } else if (action === "dismiss") {
          report.status = "dismissed";
        } else {
          report.status = "open";
        }
        report.action = action;
        report.reviewedAt = now;
        report.reviewedBy = account.username;

        db.adminAuditLog ||= [];
        db.adminAuditLog.push({ id: randomUUID(), category: "community", action, actor: account.username,
          target: report.worldName || world?.name || "Unknown world", reportId: report.id, worldId: report.worldId,
          reason: report.reason || "", createdAt: now });
        if (db.adminAuditLog.length > 500) db.adminAuditLog.splice(0, db.adminAuditLog.length - 500);
        await persistWithRollback(() => {
          db.worldReports[reportIndex] = previousReport;
          db.adminAuditLog = previousAuditLog;
          if (world) {
            if (previousHiddenAt === undefined) delete world.hiddenAt;
            else world.hiddenAt = previousHiddenAt;
            if (previousHiddenBy === undefined) delete world.hiddenBy;
            else world.hiddenBy = previousHiddenBy;
          }
        });
        return {
          id: report.id,
          worldId: report.worldId,
          status: report.status,
          action: report.action,
          reviewedAt: report.reviewedAt,
          reviewedBy: report.reviewedBy,
          worldHidden: !!world?.hiddenAt
        };
      });
    },
    async unpublishWorld(token, worldId) {
      return serializeAccountMutation(async () => {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= clock()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof worldId !== "string") throw new AuthError("world_not_found", 404);
      const db = await load();
      const index = (db.publishedWorlds || []).findIndex((item) => item.id === worldId && item.ownerId === session.accountId);
      if (index < 0) throw new AuthError("world_not_found", 404);
      const [removedWorld] = db.publishedWorlds.splice(index, 1);
      const previousReports = Array.isArray(db.worldReports) ? db.worldReports : null;
      if (Array.isArray(db.worldReports)) db.worldReports = db.worldReports.filter((report) => report.worldId !== worldId);
      await persistWithRollback(() => {
        db.publishedWorlds.splice(Math.min(index, db.publishedWorlds.length), 0, removedWorld);
        if (previousReports) db.worldReports = previousReports;
      });
      return { unpublished: true };
    
      });
    },
    async getAdminOverview(token) {
      const { db, account } = await authenticatedAccount(token);
      if (!adminNames.has(account.username.toLowerCase())) throw new AuthError("admin_required", 403);
      const accounts = Object.values(db.accounts);
      const worlds = Array.isArray(db.publishedWorlds) ? db.publishedWorlds : [];
      const reports = Array.isArray(db.worldReports) ? db.worldReports : [];
      const cutoff = clock() - 7 * 24 * 60 * 60 * 1000;
      return { username: account.username, generatedAt: new Date(clock()).toISOString(),
        accounts: { total: accounts.length, createdLast7Days: accounts.filter((item) => Date.parse(item.createdAt || "") >= cutoff).length },
        worlds: { total: worlds.length, visible: worlds.filter((item) => !item.hiddenAt).length, hidden: worlds.filter((item) => !!item.hiddenAt).length },
        reports: { total: reports.length, open: reports.filter((item) => !item.status || item.status === "open").length, actioned: reports.filter((item) => item.status === "actioned").length, dismissed: reports.filter((item) => item.status === "dismissed").length }
      };
    },
    async getAdminAuditLog(token, options = null) {
      const { db, account } = await authenticatedAccount(token);
      if (!adminNames.has(account.username.toLowerCase())) throw new AuthError("admin_required", 403);
      const all = (Array.isArray(db.adminAuditLog) ? db.adminAuditLog : []).slice(-500).reverse().map((entry) => ({
        id: entry.id, category: entry.category || "account", action: entry.action, actor: entry.actor, target: entry.target,
        reason: entry.reason || "", reportId: entry.reportId || null, worldId: entry.worldId || null, createdAt: entry.createdAt
      }));
      if (options === null) return all.slice(0, 100);
      const limit = Number.isInteger(options.limit) ? Math.max(1, Math.min(100, options.limit)) : 50;
      const offset = Number.isInteger(options.offset) ? Math.max(0, options.offset) : 0;
      const category = ["account", "community"].includes(options.category) ? options.category : "";
      const filtered = category ? all.filter((entry) => entry.category === category) : all;
      return { entries: filtered.slice(offset, offset + limit), total: filtered.length, limit, offset, hasMore: offset + limit < filtered.length };
    },
    async getAdminAccounts(token, options = null) {
      const { db, account } = await authenticatedAccount(token);
      if (!adminNames.has(account.username.toLowerCase())) throw new AuthError("admin_required", 403);
      const all = Object.values(db.accounts).map((item) => ({
        id: item.id, username: item.username, createdAt: item.createdAt || null,
        hasProfile: !!item.profile, profileUpdatedAt: item.profileUpdatedAt || null,
        suspendedAt: item.suspendedAt || null, suspensionReason: item.suspensionReason || null,
        isAdmin: adminNames.has(item.username.toLowerCase())
      })).sort((a, b) => a.username.localeCompare(b.username));
      // Preserve the original array response for internal callers while the
      // admin HTTP interface uses bounded, server-side search and pagination.
      if (options === null) return all;
      const limit = Number.isInteger(options.limit) ? Math.max(1, Math.min(100, options.limit)) : 50;
      const offset = Number.isInteger(options.offset) ? Math.max(0, options.offset) : 0;
      const query = typeof options.query === "string" ? options.query.trim().toLowerCase().slice(0, 20) : "";
      const filtered = query ? all.filter((item) => item.username.toLowerCase().includes(query)) : all;
      return {
        accounts: filtered.slice(offset, offset + limit),
        total: filtered.length,
        limit,
        offset,
        hasMore: offset + limit < filtered.length
      };
    },
    async setAdminAccountStatus(token, accountId, action, reason = "") {
      return serializeAccountMutation(async () => {
        const { db, account: actor } = await authenticatedAccount(token);
        if (!adminNames.has(actor.username.toLowerCase())) throw new AuthError("admin_required", 403);
        if (typeof accountId !== "string" || !/^[0-9a-f-]{36}$/i.test(accountId) || !["suspend", "restore"].includes(action)) throw new AuthError("invalid_account_action");
        const target = Object.values(db.accounts).find((item) => item.id === accountId);
        if (!target) throw new AuthError("account_not_found", 404);
        if (adminNames.has(target.username.toLowerCase())) throw new AuthError("protected_admin_account", 403);
        if (action === "suspend") {
          const cleanReason = typeof reason === "string" ? reason.replace(/[\\u0000-\\u001f\\u007f]/g, "").trim().slice(0, 180) : "";
          if (!cleanReason) throw new AuthError("suspension_reason_required");
          const previousAt = target.suspendedAt, previousReason = target.suspensionReason, previousAuditLog = [...(db.adminAuditLog || [])];
          const audit = { id: randomUUID(), action: "suspend", actor: actor.username, target: target.username, reason: cleanReason, createdAt: new Date(clock()).toISOString() };
          target.suspendedAt = audit.createdAt; target.suspensionReason = cleanReason;
          db.adminAuditLog ||= []; db.adminAuditLog.push(audit); if (db.adminAuditLog.length > 500) db.adminAuditLog.splice(0, db.adminAuditLog.length - 500);
          try { await persist(); } catch (error) {
            db.adminAuditLog = previousAuditLog;
            if (previousAt === undefined) delete target.suspendedAt; else target.suspendedAt = previousAt;
            if (previousReason === undefined) delete target.suspensionReason; else target.suspensionReason = previousReason;
            throw error;
          }
          let sessionsRevoked = 0;
          for (const [sessionToken, activeSession] of sessions) if (activeSession.accountId === target.id) { sessions.delete(sessionToken); sessionsRevoked += 1; }
          return { changed: true, suspended: true, sessionsRevoked };
        }
        const previousAt = target.suspendedAt, previousReason = target.suspensionReason, previousAuditLog = [...(db.adminAuditLog || [])];
        const audit = { id: randomUUID(), action: "restore", actor: actor.username, target: target.username, reason: "", createdAt: new Date(clock()).toISOString() };
        delete target.suspendedAt; delete target.suspensionReason;
        db.adminAuditLog ||= []; db.adminAuditLog.push(audit); if (db.adminAuditLog.length > 500) db.adminAuditLog.splice(0, db.adminAuditLog.length - 500);
        try { await persist(); } catch (error) {
          db.adminAuditLog = previousAuditLog;
          if (previousAt !== undefined) target.suspendedAt = previousAt;
          if (previousReason !== undefined) target.suspensionReason = previousReason;
          throw error;
        }
        return { changed: true, suspended: false, sessionsRevoked: 0 };
      });
    },
    async listAccountSessions(token) { return listAccountSessions(token); },
    async revokeAccountSession(token, sessionId) {
      const { account } = await authenticatedAccount(token);
      if (typeof sessionId !== "string" || !/^[0-9a-f-]{36}$/i.test(sessionId)) throw new AuthError("session_not_found", 404);
      const target = [...sessions.entries()].find(([, session]) => session.id === sessionId && session.accountId === account.id);
      if (!target) throw new AuthError("session_not_found", 404);
      if (target[0] === token) throw new AuthError("current_session_protected", 400);
      sessions.delete(target[0]);
      return { revoked: true };
    },
    async revokeOtherSessions(token) {
      const session = sessions.get(token);
      const now = clock();
      if (!session || session.expiresAt <= now) {
        if (session) sessions.delete(token);
        throw new AuthError("unauthorized", 401);
      }
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      if (!account || account.suspendedAt) throw new AuthError("unauthorized", 401);
      let revoked = 0;
      for (const [activeToken, activeSession] of sessions) {
        if (activeSession.expiresAt <= now) {
          sessions.delete(activeToken);
        } else if (activeToken !== token && activeSession.accountId === account.id) {
          sessions.delete(activeToken);
          revoked += 1;
        }
      }
      return { revoked };
    },
    async loadRoomSnapshots() {
      if (!postgresPool) return null;
      await load();
      await postgresPool.query("CREATE TABLE IF NOT EXISTS quanta_room_state (room_name text PRIMARY KEY, revision integer NOT NULL DEFAULT 1, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
      await postgresPool.query("ALTER TABLE quanta_room_state ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1");
      const result = await postgresPool.query("SELECT room_name, data, revision FROM quanta_room_state ORDER BY room_name");
      return result.rows.map((row) => [row.room_name, row.data, Number.isSafeInteger(row.revision) ? row.revision : 1]);
    },
    async saveRoomSnapshot(roomName, snapshot, expectedRevision = null) {
      if (!postgresPool) return false;
      if (expectedRevision !== null && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) throw new TypeError("invalid_room_revision");
      if (!isValidRoomSnapshot(roomName, snapshot)) {
        throw new TypeError("invalid_room_snapshot");
      }
      await load();
      const operation = roomSnapshotWrite.catch(() => {}).then(async () => {
        await ensureRoomTable();
        const result = expectedRevision === null
          ? await postgresPool.query("INSERT INTO quanta_room_state (room_name, revision, data, updated_at) VALUES ($1, 1, $2::jsonb, now()) ON CONFLICT (room_name) DO UPDATE SET revision = quanta_room_state.revision + 1, data = EXCLUDED.data, updated_at = now() RETURNING revision", [roomName, JSON.stringify(snapshot)])
          : await postgresPool.query("INSERT INTO quanta_room_state (room_name, revision, data, updated_at) VALUES ($1, 1, $2::jsonb, now()) ON CONFLICT (room_name) DO UPDATE SET revision = quanta_room_state.revision + 1, data = EXCLUDED.data, updated_at = now() WHERE quanta_room_state.revision = $3 RETURNING revision", [roomName, JSON.stringify(snapshot), expectedRevision]);
        if (expectedRevision !== null && !result.rows.length) {
          const error = new Error("room_revision_conflict");
          error.code = "ROOM_REVISION_CONFLICT";
          throw error;
        }
        return Number(result.rows[0]?.revision || expectedRevision + 1 || 1);
      });
      roomSnapshotWrite = operation;
      return await operation;
    },
    async saveRoomSnapshotMerged(roomName, baseSnapshot, nextSnapshot, expectedRevision = 0) {
      if (!postgresPool) return false;
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new TypeError("invalid_room_revision");
      if (!isValidRoomSnapshot(roomName, baseSnapshot) || !isValidRoomSnapshot(roomName, nextSnapshot)) throw new TypeError("invalid_room_snapshot");
      await load();
      const operation = roomSnapshotWrite.catch(() => {}).then(async () => {
        await ensureRoomTable();
        let revision = expectedRevision;
        let candidate = nextSnapshot;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const currentResult = await postgresPool.query("SELECT room_name, data, revision FROM quanta_room_state WHERE room_name = $1", [roomName]);
          const current = currentResult.rows[0];
          const currentRevision = current ? Number(current.revision) : 0;
          if (currentRevision !== revision) {
            const latest = current?.data || { objectives: [], buildBlocks: [] };
            const baseObjectives = new Set(baseSnapshot.objectives);
            const nextObjectives = new Set(nextSnapshot.objectives);
            const mergedObjectives = new Set(latest.objectives || []);
            for (const key of baseObjectives) if (!nextObjectives.has(key)) mergedObjectives.delete(key);
            for (const key of nextObjectives) if (!baseObjectives.has(key)) mergedObjectives.add(key);
            const baseBlocks = new Map(baseSnapshot.buildBlocks.map((block) => [block.id, block]));
            const nextBlocks = new Map(nextSnapshot.buildBlocks.map((block) => [block.id, block]));
            const mergedBlocks = new Map((latest.buildBlocks || []).map((block) => [block.id, block]));
            for (const [id, block] of baseBlocks) {
              if (!nextBlocks.has(id)) mergedBlocks.delete(id);
              else if (JSON.stringify(nextBlocks.get(id)) !== JSON.stringify(block)) mergedBlocks.set(id, nextBlocks.get(id));
            }
            for (const [id, block] of nextBlocks) if (!baseBlocks.has(id)) mergedBlocks.set(id, block);
            candidate = { objectives: [...mergedObjectives], buildBlocks: [...mergedBlocks.values()] };
            if (!isValidRoomSnapshot(roomName, candidate)) throw new TypeError("invalid_room_snapshot_after_merge");
            revision = currentRevision;
          }
          const saved = await postgresPool.query("INSERT INTO quanta_room_state (room_name, revision, data, updated_at) VALUES ($1, 1, $2::jsonb, now()) ON CONFLICT (room_name) DO UPDATE SET revision = quanta_room_state.revision + 1, data = EXCLUDED.data, updated_at = now() WHERE quanta_room_state.revision = $3 RETURNING revision", [roomName, JSON.stringify(candidate), revision]);
          if (saved.rows.length) return { revision: Number(saved.rows[0].revision), snapshot: candidate };
          const refreshed = await postgresPool.query("SELECT room_name, data, revision FROM quanta_room_state WHERE room_name = $1", [roomName]);
          revision = refreshed.rows[0] ? Number(refreshed.rows[0].revision) : 0;
        }
        const error = new Error("room_revision_conflict");
        error.code = "ROOM_REVISION_CONFLICT";
        throw error;
      });
      roomSnapshotWrite = operation;
      return await operation;
    },
    async ready() { await load(); return true; },
    async healthCheck() {
      try {
        await load();
        if (postgresPool) await postgresPool.query("SELECT 1");
        return { ready: true, storage: postgresPool ? "postgresql" : "file" };
      } catch {
        return { ready: false, storage: postgresPool ? "postgresql" : "file" };
      }
    },
    async close() {
      await writeQueue.catch(() => {});
      await roomSnapshotWrite.catch(() => {});
      if (ownsDatabasePool) await postgresPool.end();
    },
    logout(token) { sessions.delete(token); }
  };
}
