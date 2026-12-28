import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const scrypt = promisify(scryptCallback);
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class AuthError extends Error {
  constructor(code, status = 400) { super(code); this.name = "AuthError"; this.code = code; this.status = status; }
}

export function createAuthStore({ filePath = process.env.QUANTA_DATA_FILE || "./data/accounts.json" } = {}) {
  const sessions = new Map();
  let database = null;
  let databaseLoadPromise = null;
  let writeQueue = Promise.resolve();

  async function load() {
    if (database) return database;
    if (!databaseLoadPromise) {
      databaseLoadPromise = (async () => {
        try {
          const parsed = JSON.parse(await readFile(filePath, "utf8"));
          if (!parsed || parsed.version !== 1 || !parsed.accounts || typeof parsed.accounts !== "object") throw new Error("invalid_store");
          database = parsed;
          if (!Array.isArray(database.friendRequests)) database.friendRequests = [];
          for (const account of Object.values(database.accounts)) if (!Array.isArray(account.friends)) account.friends = [];
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          database = { version: 1, accounts: {}, friendRequests: [] };
        }
        return database;
      })();
    }
    try { return await databaseLoadPromise; }
    finally { databaseLoadPromise = null; }
  }

  async function persist() {
    const snapshot = JSON.stringify(database);
    writeQueue = writeQueue.then(async () => {
      await mkdir(dirname(filePath), { recursive: true });
      const temporary = filePath + "." + randomUUID() + ".tmp";
      await writeFile(temporary, snapshot, { mode: 0o600 });
      await rename(temporary, filePath);
    });
    await writeQueue;
  }

  async function issueSession(account) {
    const token = randomBytes(32).toString("base64url");
    sessions.set(token, { accountId: account.id, expiresAt: Date.now() + SESSION_TTL_MS });
    return { token, username: account.username, expiresIn: SESSION_TTL_MS / 1000 };
  }

  return {
    async register(username, password) {
      const db = await load();
      if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) throw new AuthError("invalid_username");
      if (typeof password !== "string" || password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) throw new AuthError("invalid_password");
      const key = username.toLowerCase();
      if (db.accounts[key]) throw new AuthError("username_unavailable", 409);
      const salt = randomBytes(16);
      const derived = await scrypt(password, salt, 64);
      const account = { id: randomUUID(), username, salt: salt.toString("hex"), passwordHash: derived.toString("hex"), createdAt: new Date().toISOString(), profile: null, friends: [] };
      db.accounts[key] = account;
      await persist();
      return issueSession(account);
    },
    async login(username, password) {
      const db = await load();
      const key = typeof username === "string" ? username.toLowerCase() : "";
      const account = db.accounts[key];
      if (!account || typeof password !== "string") throw new AuthError("invalid_credentials", 401);
      const expected = Buffer.from(account.passwordHash, "hex");
      const actual = Buffer.from(await scrypt(password, Buffer.from(account.salt, "hex"), 64));
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new AuthError("invalid_credentials", 401);
      return issueSession(account);
    },
    async getAccount(token) {
      const session = sessions.get(token);
      if (!session) return null;
      if (session.expiresAt <= Date.now()) { sessions.delete(token); return null; }
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      return account ? { id: account.id, username: account.username } : null;
    },
    async getProfile(token) {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= Date.now()) { if (session) sessions.delete(token); return null; }
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      return account ? account.profile : null;
    },
    async saveProfile(token, profile) {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= Date.now()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (!profile || typeof profile !== "object" || Array.isArray(profile)) throw new AuthError("invalid_profile");
      const encoded = JSON.stringify(profile);
      if (Buffer.byteLength(encoded, "utf8") > 32768) throw new AuthError("profile_too_large", 413);
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      if (!account) throw new AuthError("unauthorized", 401);
      account.profile = JSON.parse(encoded);
      account.profileUpdatedAt = new Date().toISOString();
      await persist();
      return account.profile;
    },
    async listFriends(token) {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= Date.now()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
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
      const session = sessions.get(token);
      if (!session || session.expiresAt <= Date.now()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) throw new AuthError("invalid_username");
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      const target = db.accounts[username.toLowerCase()];
      if (!account || !target) throw new AuthError("friend_not_found", 404);
      if (target.id === account.id) throw new AuthError("cannot_friend_self", 400);
      if (!Array.isArray(account.friends)) account.friends = [];
      if (account.friends.includes(target.id)) throw new AuthError("already_friends", 409);
      const existing = db.friendRequests.find((item) => (item.fromId === account.id && item.toId === target.id) || (item.fromId === target.id && item.toId === account.id));
      if (existing) throw new AuthError("friend_request_exists", 409);
      const request = { id: randomUUID(), fromId: account.id, toId: target.id, createdAt: new Date().toISOString() };
      db.friendRequests.push(request);
      await persist();
      return { id: request.id, to: { id: target.id, username: target.username }, createdAt: request.createdAt };
    },
    async respondFriendRequest(token, requestId, accept) {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= Date.now()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof requestId !== "string" || typeof accept !== "boolean") throw new AuthError("invalid_friend_response");
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      const index = db.friendRequests.findIndex((item) => item.id === requestId && item.toId === session.accountId);
      if (!account) throw new AuthError("unauthorized", 401);
      if (index < 0) throw new AuthError("friend_request_not_found", 404);
      const [request] = db.friendRequests.splice(index, 1);
      const sender = Object.values(db.accounts).find((item) => item.id === request.fromId);
      if (accept && sender) {
        if (!Array.isArray(account.friends)) account.friends = [];
        if (!Array.isArray(sender.friends)) sender.friends = [];
        if (!account.friends.includes(sender.id)) account.friends.push(sender.id);
        if (!sender.friends.includes(account.id)) sender.friends.push(account.id);
      }
      await persist();
      return { accepted: accept, username: sender?.username || null };
    },
    async cancelFriendRequest(token, requestId) {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= Date.now()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      if (typeof requestId !== "string") throw new AuthError("invalid_friend_request");
      const db = await load();
      const index = db.friendRequests.findIndex((item) => item.id === requestId && item.fromId === session.accountId);
      if (index < 0) throw new AuthError("friend_request_not_found", 404);
      db.friendRequests.splice(index, 1);
      await persist();
      return { cancelled: true };
    },
    async removeFriend(token, friendId) {
      const session = sessions.get(token);
      if (!session || session.expiresAt <= Date.now()) { if (session) sessions.delete(token); throw new AuthError("unauthorized", 401); }
      const db = await load();
      const account = Object.values(db.accounts).find((item) => item.id === session.accountId);
      const friend = Object.values(db.accounts).find((item) => item.id === friendId);
      if (!account || !friend || !account.friends?.includes(friend.id)) throw new AuthError("friend_not_found", 404);
      account.friends = account.friends.filter((id) => id !== friend.id);
      friend.friends = (friend.friends || []).filter((id) => id !== account.id);
      await persist();
      return { removed: true };
    },
    logout(token) { sessions.delete(token); }
  };
}
