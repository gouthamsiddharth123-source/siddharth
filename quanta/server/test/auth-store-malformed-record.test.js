import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuthStore } from "../auth-store.js";

test("version-one database rejects malformed account records without modifying the file", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-invalid-account-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const malformed = { version: 1, accounts: { broken: null } };
  const original = JSON.stringify(malformed);
  await writeFile(filePath, original, "utf8");

  const store = createAuthStore({ filePath });
  await assert.rejects(
    store.login("broken", "a-long-test-password-123"),
    (error) => error.message === "invalid_store"
  );
  assert.equal(await (await import("node:fs/promises")).readFile(filePath, "utf8"), original);
});
test("malformed primary account records recover only from a valid verified backup", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-invalid-primary-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const malformed = JSON.stringify({ version: 1, accounts: { broken: null } });
  const validBackup = JSON.stringify({ version: 1, accounts: {} });
  await writeFile(filePath, malformed, "utf8");
  await writeFile(filePath + ".bak", validBackup, "utf8");

  const store = createAuthStore({ filePath });
  await assert.rejects(
    store.login("broken", "a-long-test-password-123"),
    (error) => error.message === "invalid_credentials"
  );
  assert.equal(await (await import("node:fs/promises")).readFile(filePath, "utf8"), validBackup);
});
test("version-one database rejects usernames outside the registration format", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-invalid-username-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const account = {
    id: "legacy-account-id",
    username: "ab",
    salt: "a".repeat(32),
    passwordHash: "b".repeat(128)
  };
  const original = JSON.stringify({ version: 1, accounts: { ab: account } });
  await writeFile(filePath, original, "utf8");

  const store = createAuthStore({ filePath });
  await assert.rejects(
    store.login("ab", "a-long-test-password-123"),
    (error) => error.message === "invalid_store"
  );
  assert.equal(await (await import("node:fs/promises")).readFile(filePath, "utf8"), original);
});

test("backup recovery fails closed when the primary path cannot be replaced", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-recovery-replace-failure-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  await mkdir(filePath);
  const validBackup = JSON.stringify({ version: 1, accounts: {} });
  await writeFile(filePath + ".bak", validBackup, "utf8");

  const store = createAuthStore({ filePath });
  await assert.rejects(
    store.login("missing", "a-long-test-password-123"),
    (error) => error.message === "account_store_recovery_failed"
  );
  assert.equal(await (await import("node:fs/promises")).readFile(filePath + ".bak", "utf8"), validBackup);
  assert.equal((await stat(filePath)).isDirectory(), true);
});

test("version-one database rejects malformed optional collections instead of discarding them", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-invalid-collection-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const original = JSON.stringify({ version: 1, accounts: {}, friendRequests: { pending: 1 } });
  await writeFile(filePath, original, "utf8");

  const store = createAuthStore({ filePath });
  await assert.rejects(
    store.login("missing", "a-long-test-password-123"),
    (error) => error.message === "invalid_store"
  );
  assert.equal(await (await import("node:fs/promises")).readFile(filePath, "utf8"), original);
});

test("version-one database rejects non-array account friends without discarding the value", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-invalid-friends-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const account = {
    id: "legacy-account-id",
    username: "valid_user",
    salt: "a".repeat(32),
    passwordHash: "b".repeat(128),
    friends: { unexpected: true }
  };
  const original = JSON.stringify({ version: 1, accounts: { valid_user: account } });
  await writeFile(filePath, original, "utf8");

  const store = createAuthStore({ filePath });
  await assert.rejects(
    store.login("valid_user", "a-long-test-password-123"),
    (error) => error.message === "invalid_store"
  );
  assert.equal(await (await import("node:fs/promises")).readFile(filePath, "utf8"), original);
});

test("version-one database rejects duplicate account identifiers", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-duplicate-account-id-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const base = {
    id: "duplicate-account-id",
    salt: "a".repeat(32),
    passwordHash: "b".repeat(128)
  };
  const original = JSON.stringify({
    version: 1,
    accounts: {
      first_user: { ...base, username: "first_user" },
      second_user: { ...base, username: "second_user" }
    }
  });
  await writeFile(filePath, original, "utf8");

  const store = createAuthStore({ filePath });
  await assert.rejects(
    store.login("first_user", "a-long-test-password-123"),
    (error) => error.message === "invalid_store"
  );
  assert.equal(await (await import("node:fs/promises")).readFile(filePath, "utf8"), original);
});

test("version-one legacy database receives defaults only for omitted optional fields", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-legacy-defaults-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const legacyAccount = {
    id: "legacy-account-id",
    username: "legacy_user",
    salt: "a".repeat(32),
    passwordHash: "b".repeat(128)
  };
  await writeFile(filePath, JSON.stringify({ version: 1, accounts: { legacy_user: legacyAccount } }), "utf8");

  const store = createAuthStore({ filePath });
  await store.register("new_user", "a-long-test-password-123");
  const saved = JSON.parse(await (await import("node:fs/promises")).readFile(filePath, "utf8"));

  for (const collectionName of ["friendRequests", "roomInvites", "publishedWorlds", "creatorProjects", "worldReports"]) {
    assert.deepEqual(saved[collectionName], []);
  }
  assert.deepEqual(saved.accounts.legacy_user.friends, []);
  assert.equal(saved.accounts.new_user.username, "new_user");
});

test("concurrent registrations persist both accounts without losing either write", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-concurrent-register-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });

  const sessions = await Promise.all([
    store.register("parallel_one", "a-long-test-password-123"),
    store.register("parallel_two", "another-long-password-456")
  ]);

  assert.equal(sessions.length, 2);
  const persisted = JSON.parse(await (await import("node:fs/promises")).readFile(filePath, "utf8"));
  assert.equal(persisted.accounts.parallel_one.username, "parallel_one");
  assert.equal(persisted.accounts.parallel_two.username, "parallel_two");
  assert.notEqual(persisted.accounts.parallel_one.id, persisted.accounts.parallel_two.id);
});

test("concurrent registrations for the same username create exactly one account", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-duplicate-register-race-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });

  const results = await Promise.allSettled([
    store.register("race_user", "a-long-test-password-123"),
    store.register("race_user", "another-long-password-456")
  ]);

  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected");
  assert.equal(rejected.reason.code, "username_unavailable");
  const persisted = JSON.parse(await (await import("node:fs/promises")).readFile(filePath, "utf8"));
  assert.deepEqual(Object.keys(persisted.accounts), ["race_user"]);
});
