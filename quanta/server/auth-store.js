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
  let writeQueue = Promise.resolve();

  async function load() {
    if (database) return database;
    try {
      const parsed = JSON.parse(await readFile(filePath, "utf8"));
      if (!parsed || parsed.version !== 1 || !parsed.accounts || typeof parsed.accounts !== "object") throw new Error("invalid_store");
      database = parsed;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      database = { version: 1, accounts: {} };
    }
    return database;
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
      const account = { id: randomUUID(), username, salt: salt.toString("hex"), passwordHash: derived.toString("hex"), createdAt: new Date().toISOString(), profile: null };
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
    logout(token) { sessions.delete(token); }
  };
}
