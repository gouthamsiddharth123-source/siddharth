import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthError, createAuthStore } from "../auth-store.js";

test("registered accounts can save and restore cloud profiles after a server restart", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const firstStore = createAuthStore({ filePath });
  const created = await firstStore.register("Pilot_One", "a-long-test-password-123");
  assert.equal(created.username, "Pilot_One");
  const profile = { displayName: "Pilot", xp: 120, worldsCleared: [0, 2], settings: { sound: true } };
  assert.deepEqual(await firstStore.saveProfile(created.token, profile), profile);
  const restartedStore = createAuthStore({ filePath });
  const login = await restartedStore.login("pilot_one", "a-long-test-password-123");
  assert.equal(login.username, "Pilot_One");
  assert.deepEqual(await restartedStore.getProfile(login.token), profile);
  assert.equal(await restartedStore.getAccount(login.token).then((account) => account.username), "Pilot_One");
});

test("corrupt account database recovers from its last verified backup", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const created = await store.register("BackupPilot", "a-long-backup-password-123");
  const profile = { displayName: "Backup Pilot", xp: 245, worldsCleared: [1, 3] };
  await store.saveProfile(created.token, profile);
  await store.saveProfile(created.token, { ...profile, xp: 246 });

  const backup = await readFile(filePath + ".bak", "utf8");
  assert.ok(JSON.parse(backup).accounts);
  await writeFile(filePath, "{corrupted primary database", "utf8");

  const recoveredStore = createAuthStore({ filePath });
  const login = await recoveredStore.login("backuppilot", "a-long-backup-password-123");
  assert.equal(login.username, "BackupPilot");
  assert.deepEqual(await recoveredStore.getProfile(login.token), profile);
  assert.deepEqual(JSON.parse(await readFile(filePath, "utf8")).accounts, JSON.parse(backup).accounts);
});

test("account registration validates usernames and passwords and prevents duplicates", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  await assert.rejects(store.register("ab", "a-long-test-password-123"), (error) => error instanceof AuthError && error.code === "invalid_username");
  await assert.rejects(store.register("Pilot", "short"), (error) => error instanceof AuthError && error.code === "invalid_password");
  await store.register("Pilot", "a-long-test-password-123");
  await assert.rejects(store.register("pilot", "a-long-test-password-123"), (error) => error instanceof AuthError && error.code === "username_unavailable");
  await assert.rejects(store.login("Pilot", "wrong-password"), (error) => error instanceof AuthError && error.code === "invalid_credentials");
});





test("session issuance uses one consistent clock reading", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-session-clock-sample-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let clockCalls = 0;
  const store = createAuthStore({
    filePath: join(directory, "accounts.json"),
    clock: () => {
      clockCalls += 1;
      return 1_800_000_000_000 + clockCalls * 100;
    }
  });

  const account = await store.register("ClockSample", "a-long-clock-sample-password-123");
  assert.equal(clockCalls, 1);
  const persisted = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8"));
  assert.equal(persisted.accounts.clocksample.createdAt, new Date(1_800_000_000_100).toISOString());
  assert.equal((await store.getAccount(account.token)).username, "ClockSample");
  assert.equal(clockCalls, 2);
  await store.saveProfile(account.token, { displayName: "Clock Sample" });
  const updated = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8"));
  assert.equal(updated.accounts.clocksample.profileUpdatedAt, new Date(1_800_000_000_300).toISOString());
  assert.equal(clockCalls, 3);
});

test("auth store prunes expired sessions and enforces an active session limit", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-session-cap-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  let now = 1_800_000_000_000;
  const store = createAuthStore({ filePath, maxSessions: 1, sessionTtlMs: 25, clock: () => now });
  const first = await store.register("SessionFirst", "a-long-first-session-password-123");
  await assert.rejects(store.login("SessionFirst", "a-long-first-session-password-123"), (error) =>
    error instanceof AuthError && error.code === "session_capacity" && error.status === 503
  );
  now += 25;
  assert.equal(await store.getAccount(first.token), null);
  const renewed = await store.login("SessionFirst", "a-long-first-session-password-123");
  assert.equal(renewed.username, first.username);
  assert.notEqual(renewed.token, first.token);
});



test("failed registration releases its reserved session slot", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-session-reservation-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath, maxSessions: 1 });
  await mkdir(filePath);
  await assert.rejects(store.register("RetrySession", "a-long-retry-password-123"));
  await rmdir(filePath);
  const account = await store.register("RetrySession", "a-long-retry-password-123");
  assert.equal(account.username, "RetrySession");
});

test("auth store validates the configured active session limit", () => {
  assert.throws(() => createAuthStore({ maxSessions: 0 }), RangeError);
  assert.throws(() => createAuthStore({ maxSessions: 1.5 }), RangeError);
});

test("login uses a generic credential failure for unknown users and bounds password input", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-login-hardening-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  await store.register("KnownPilot", "a-long-known-password-123");
  await assert.rejects(store.login("MissingPilot", "a-long-known-password-123"), (error) =>
    error instanceof AuthError && error.code === "invalid_credentials" && error.status === 401
  );
  await assert.rejects(store.login("KnownPilot", "x".repeat(129)), (error) =>
    error instanceof AuthError && error.code === "invalid_credentials" && error.status === 401
  );
  await assert.rejects(store.login("KnownPilot", ""), (error) =>
    error instanceof AuthError && error.code === "invalid_credentials" && error.status === 401
  );
});

test("cloud profile writes require a live session and enforce a size limit", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  await assert.rejects(store.saveProfile("not-a-session", {}), (error) => error.code === "unauthorized");
  const account = await store.register("Builder", "another-long-password-456");
  await assert.rejects(store.saveProfile(account.token, { data: "x".repeat(33000) }), (error) => error.code === "profile_too_large");
  store.logout(account.token);
  await assert.rejects(store.saveProfile(account.token, {}), (error) => error.code === "unauthorized");
});


test("concurrent friend requests for the same pair create only one pending request", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friend-request-race-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const sender = await store.register("FriendRaceA", "a-long-friend-race-password-123");
  const recipient = await store.register("FriendRaceB", "a-long-friend-race-password-123");

  const results = await Promise.allSettled([
    store.requestFriend(sender.token, "FriendRaceB"),
    store.requestFriend(sender.token, "FriendRaceB")
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  const senderFriends = await store.listFriends(sender.token);
  const recipientFriends = await store.listFriends(recipient.token);
  assert.equal(senderFriends.outgoing.length, 1);
  assert.equal(recipientFriends.incoming.length, 1);
});

test("failed friend-request persistence removes the unsaved request from memory", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friend-rollback-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const sender = await store.register("FriendSender", "a-long-sender-password-123");
  await store.register("FriendTarget", "a-long-target-password-123");

  await rename(filePath, filePath + ".backup");
  await mkdir(filePath);

  await assert.rejects(store.requestFriend(sender.token, "FriendTarget"));
  const friends = await store.listFriends(sender.token);
  assert.deepEqual(friends.outgoing, []);
  assert.deepEqual(friends.incoming, []);
});



test("friend removal applies one timestamp to every revoked room invitation", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friend-remove-clock-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let currentTime = 1_800_000_000_000;
  const clock = () => currentTime++;
  const store = createAuthStore({ filePath: join(directory, "accounts.json"), clock });
  const sender = await store.register("RemoveClockSender", "a-long-remove-clock-sender-password");
  const friend = await store.register("RemoveClockFriend", "a-long-remove-clock-friend-password");
  const request = await store.requestFriend(sender.token, "RemoveClockFriend");
  await store.respondFriendRequest(friend.token, request.id, true);
  await store.createRoomInvite(sender.token, friend.id, "remove-room-one");
  await store.createRoomInvite(sender.token, friend.id, "remove-room-two");

  const expectedRevocation = new Date(currentTime).toISOString();
  await store.removeFriend(sender.token, friend.id);
  const persisted = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8"));
  const revoked = persisted.roomInvites.map((invite) => invite.revokedAt);
  assert.equal(revoked.length, 2);
  assert.deepEqual(revoked, [expectedRevocation, expectedRevocation]);
});

test("failed friend-removal persistence restores both friend lists", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friend-remove-rollback-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const first = await store.register("RemoveFirst", "a-long-first-password-123");
  const second = await store.register("RemoveSecond", "a-long-second-password-123");
  const request = await store.requestFriend(first.token, "RemoveSecond");
  await store.respondFriendRequest(second.token, request.id, true);

  await rename(filePath, filePath + ".backup");
  await mkdir(filePath);

  await assert.rejects(store.removeFriend(first.token, second.id));
  const firstFriends = await store.listFriends(first.token);
  const secondFriends = await store.listFriends(second.token);
  assert.equal(firstFriends.friends.length, 1);
  assert.equal(secondFriends.friends.length, 1);
  assert.equal(firstFriends.friends[0].id, second.id);
  assert.equal(secondFriends.friends[0].id, first.id);
});

test("room invite cancellation timestamps the revocation from its session clock snapshot", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-cancel-clock-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let currentTime = 1_800_000_000_000;
  const clock = () => currentTime++;
  const store = createAuthStore({ filePath: join(directory, "accounts.json"), clock });
  const sender = await store.register("CancelClockSender", "a-long-cancel-clock-sender-password");
  const friend = await store.register("CancelClockFriend", "a-long-cancel-clock-friend-password");
  const request = await store.requestFriend(sender.token, "CancelClockFriend");
  await store.respondFriendRequest(friend.token, request.id, true);
  const invite = await store.createRoomInvite(sender.token, friend.id, "cancel-clock-room");

  const expectedRevocation = new Date(currentTime).toISOString();
  await store.cancelRoomInvite(sender.token, invite.id);
  const persisted = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8"));
  assert.equal(persisted.roomInvites[0].revokedAt, expectedRevocation);
});

test("failed room-invite persistence removes the unsaved invite from memory", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-invite-rollback-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const sender = await store.register("InviteSender", "a-long-sender-password-123");
  const recipient = await store.register("InviteTarget", "a-long-target-password-123");
  const request = await store.requestFriend(sender.token, "InviteTarget");
  await store.respondFriendRequest(recipient.token, request.id, true);

  await rename(filePath, filePath + ".backup");
  await mkdir(filePath);

  await assert.rejects(store.createRoomInvite(sender.token, recipient.id, "private-room"));
  const invites = await store.listRoomInvites(sender.token);
  assert.deepEqual(invites.outgoing, []);
});

test("friend-request creation uses one clock snapshot for session and audit timestamp", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-friend-request-clock-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const baseTime = 1_800_000_000_000;
  let currentTime = baseTime;
  let advanceAfterNextRead = false;
  const clock = () => {
    const value = currentTime;
    if (advanceAfterNextRead) {
      currentTime += 24 * 60 * 60 * 1000;
      advanceAfterNextRead = false;
    }
    return value;
  };
  const store = createAuthStore({ filePath: join(directory, "accounts.json"), clock });
  const sender = await store.register("RequestClockSender", "a-long-request-clock-sender-password");
  await store.register("RequestClockTarget", "a-long-request-clock-target-password");

  advanceAfterNextRead = true;
  const request = await store.requestFriend(sender.token, "RequestClockTarget");
  assert.equal(request.createdAt, new Date(baseTime).toISOString());
  const persisted = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8"));
  assert.equal(persisted.friendRequests[0].createdAt, new Date(baseTime).toISOString());
});

test("room-invite listing uses one clock snapshot for session and expiry filtering", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-list-clock-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const baseTime = 1_800_000_000_000;
  let currentTime = baseTime;
  let advanceAfterNextRead = false;
  const clock = () => {
    const value = currentTime;
    if (advanceAfterNextRead) {
      currentTime += 2 * 24 * 60 * 60 * 1000;
      advanceAfterNextRead = false;
    }
    return value;
  };
  const store = createAuthStore({ filePath: join(directory, "accounts.json"), clock });
  const sender = await store.register("ListClockSender", "a-long-list-clock-sender-password");
  const recipient = await store.register("ListClockTarget", "a-long-list-clock-target-password");
  const request = await store.requestFriend(sender.token, "ListClockTarget");
  await store.respondFriendRequest(recipient.token, request.id, true);
  const invite = await store.createRoomInvite(sender.token, recipient.id, "list-clock-room");

  currentTime = invite.expiresAt - 1;
  advanceAfterNextRead = true;
  const listed = await store.listRoomInvites(recipient.token);
  assert.equal(listed.incoming.some((item) => item.id === invite.id), true);
});

test("room invite creation uses one clock snapshot for session and expiry", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-create-clock-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const baseTime = 1_800_000_000_000;
  let currentTime = baseTime;
  let advanceAfterNextRead = false;
  const clock = () => {
    const value = currentTime;
    if (advanceAfterNextRead) {
      currentTime += 2 * 24 * 60 * 60 * 1000;
      advanceAfterNextRead = false;
    }
    return value;
  };
  const store = createAuthStore({ filePath: join(directory, "accounts.json"), clock });
  const sender = await store.register("CreateClockSender", "a-long-create-clock-sender-password");
  const friend = await store.register("CreateClockFriend", "a-long-create-clock-friend-password");
  const request = await store.requestFriend(sender.token, "CreateClockFriend");
  await store.respondFriendRequest(friend.token, request.id, true);

  advanceAfterNextRead = true;
  const invite = await store.createRoomInvite(sender.token, friend.id, "create-clock-room");
  assert.equal(invite.expiresAt, baseTime + 24 * 60 * 60 * 1000);
  const persisted = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8"));
  assert.equal(persisted.roomInvites[0].createdAt, new Date(baseTime).toISOString());
});

test("room invite acceptance uses one clock snapshot for session and invite expiry", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-room-invite-clock-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let currentTime = 1_800_000_000_000;
  let advanceAfterFirstRead = false;
  const clock = () => {
    const value = currentTime;
    if (advanceAfterFirstRead) {
      currentTime += 24 * 60 * 60 * 1000;
      advanceAfterFirstRead = false;
    }
    return value;
  };
  const store = createAuthStore({ filePath: join(directory, "accounts.json"), clock });
  const sender = await store.register("InviteClockSender", "a-long-invite-clock-sender-password");
  const recipient = await store.register("InviteClockTarget", "a-long-invite-clock-target-password");
  const request = await store.requestFriend(sender.token, "InviteClockTarget");
  await store.respondFriendRequest(recipient.token, request.id, true);
  const invite = await store.createRoomInvite(sender.token, recipient.id, "clock-room");

  currentTime = invite.expiresAt - 1;
  advanceAfterFirstRead = true;
  const accepted = await store.acceptRoomInvite(recipient.token, invite.id);
  assert.equal(accepted.room, "clock-room");
  assert.equal(accepted.inviter, "InviteClockSender");
  const persisted = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8"));
  assert.equal(persisted.roomInvites[0].acceptedAt, new Date(invite.expiresAt - 1).toISOString());
});

test("account database loading rejects files above its configured size limit", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-oversize-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const oversized = JSON.stringify({ version: 1, accounts: {} });
  await writeFile(filePath, oversized, "utf8");
  const store = createAuthStore({ filePath, maxDatabaseFileBytes: Buffer.byteLength(oversized, "utf8") - 1 });
  await assert.rejects(store.login("Pilot", "a-long-test-password-123"), /account database exceeds the size limit/);
  assert.equal(await readFile(filePath, "utf8"), oversized);
});

test("failed cloud profile persistence restores the previous in-memory profile", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-profile-rollback-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath, maxDatabaseFileBytes: 1024 });
  const account = await store.register("ProfileRollback", "a-long-profile-rollback-password-123");
  const before = await readFile(filePath, "utf8");
  await assert.rejects(
    store.saveProfile(account.token, { data: "x".repeat(2000) }),
    /account database exceeds the size limit/
  );
  assert.equal(await store.getProfile(account.token), null);
  assert.equal(await readFile(filePath, "utf8"), before);
});

test("profile save queue recovers after a failed persistence attempt", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-profile-queue-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const account = await store.register("ProfileRetry", "a-long-profile-retry-password-123");
  const initial = { displayName: "Initial", xp: 10 };
  await store.saveProfile(account.token, initial);

  // Force the backup replacement to fail once, then remove the obstruction.
  await rm(filePath + ".bak", { force: true });
  await mkdir(filePath + ".bak");
  await assert.rejects(
    store.saveProfile(account.token, { displayName: "Rejected", xp: 20 }),
    (error) => error && (error.code === "EISDIR" || error.code === "ENOTEMPTY")
  );
  assert.deepEqual(await store.getProfile(account.token), initial);

  await rm(filePath + ".bak", { recursive: true, force: true });
  const recovered = { displayName: "Recovered", xp: 30 };
  assert.deepEqual(await store.saveProfile(account.token, recovered), recovered);
  assert.deepEqual(await store.getProfile(account.token), recovered);
  const persisted = JSON.parse(await readFile(filePath, "utf8"));
  assert.deepEqual(persisted.accounts.profileretry.profile, recovered);
});

test("a rejected profile save does not poison later queued saves", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-profile-queue-validation-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const account = await store.register("ProfileQueue", "a-long-profile-queue-password-123");
  const validProfile = { displayName: "Queue recovered", xp: 55 };

  const rejected = store.saveProfile(account.token, null);
  const accepted = store.saveProfile(account.token, validProfile);
  await assert.rejects(rejected, (error) => error.code === "invalid_profile");
  assert.deepEqual(await accepted, validProfile);
  assert.deepEqual(await store.getProfile(account.token), validProfile);

  const persisted = JSON.parse(await readFile(filePath, "utf8"));
  assert.deepEqual(persisted.accounts.profilequeue.profile, validProfile);
});

test("account database writes reject oversized snapshots without replacing existing data", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-write-limit-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const original = JSON.stringify({ version: 1, accounts: {}, friendRequests: [], roomInvites: [], publishedWorlds: [], creatorProjects: [], worldReports: [] });
  await writeFile(filePath, original, "utf8");
  const store = createAuthStore({ filePath, maxDatabaseFileBytes: Buffer.byteLength(original, "utf8") });
  await assert.rejects(store.register("BoundedPilot", "a-long-test-password-123"), /account database exceeds the size limit/);
  assert.equal(await readFile(filePath, "utf8"), original);
});

test("Creator Studio atmosphere settings persist in cloud drafts and published worlds", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-atmosphere-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const account = await store.register("SkyBuilder", "a-long-atmosphere-password-789");
  const project = {
    name: "Sunset Valley",
    description: "A lighting test world",
    genre: "Adventure",
    thumbnail: "",
    atmosphere: { preset: "sunset", fog: false, sunIntensity: 2.4, sunAzimuth: 135, sunElevation: 30 },
    objects: []
  };

  const saved = await store.saveCreatorProject(account.token, project);
  const draft = await store.getCreatorProject(account.token, saved.id);
  assert.deepEqual(draft.atmosphere, project.atmosphere);

  const published = await store.publishWorld(account.token, project);
  const world = await store.getPublishedWorld(published.id);
  assert.deepEqual(world.atmosphere, project.atmosphere);
});

test("Creator Studio atmosphere settings are normalized on cloud writes", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-atmosphere-bounds-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const account = await store.register("SkyTester", "another-atmosphere-password-789");
  const saved = await store.saveCreatorProject(account.token, {
    name: "Bounded Sky",
    atmosphere: { preset: "invalid", fog: "no", sunIntensity: 99, sunAzimuth: -90, sunElevation: 1000 },
    objects: []
  });
  const draft = await store.getCreatorProject(account.token, saved.id);
  assert.deepEqual(draft.atmosphere, {
    preset: "day", fog: true, sunIntensity: 4, sunAzimuth: 0, sunElevation: 85
  });
});


test("failed creator draft updates restore the last persisted revision", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-draft-rollback-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath, maxDatabaseFileBytes: 1500 });
  const account = await store.register("DraftRollback", "a-long-draft-rollback-password-123");
  const original = { name: "Safe Draft", description: "Persisted version", genre: "Adventure", objects: [] };
  const saved = await store.saveCreatorProject(account.token, original);
  const before = await readFile(filePath, "utf8");

  const oversizedObjects = Array.from({ length: 30 }, (_, index) => ({
    type: "box", name: "Object " + index, x: 0, y: 1, z: 0, scale: 1, color: "#336699"
  }));
  await assert.rejects(
    store.saveCreatorProject(account.token, {
      ...original, id: saved.id, revision: saved.revision, name: "Unstored Draft", objects: oversizedObjects
    }),
    /account database exceeds the size limit/
  );

  const restored = await store.getCreatorProject(account.token, saved.id);
  assert.equal(restored.name, "Safe Draft");
  assert.equal(restored.revision, 1);
  assert.deepEqual(restored.objects, []);
  assert.equal(await readFile(filePath, "utf8"), before);
});

test("cloud draft revisions prevent stale devices from overwriting newer saves", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-draft-revisions-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const account = await store.register("RevisionPilot", "a-long-revision-password-456");
  const original = { name: "First Version", description: "", genre: "Adventure", objects: [] };

  const created = await store.saveCreatorProject(account.token, original);
  assert.equal(created.revision, 1);
  const firstRead = await store.getCreatorProject(account.token, created.id);
  assert.equal(firstRead.revision, 1);

  const updated = await store.saveCreatorProject(account.token, {
    ...original, id: created.id, revision: firstRead.revision, name: "Newer Version"
  });
  assert.equal(updated.revision, 2);

  await assert.rejects(
    store.saveCreatorProject(account.token, {
      ...original, id: created.id, revision: firstRead.revision, name: "Stale Device Version"
    }),
    (error) => error instanceof AuthError && error.code === "creator_draft_conflict" && error.status === 409
  );

  const latest = await store.getCreatorProject(account.token, created.id);
  assert.equal(latest.name, "Newer Version");
  assert.equal(latest.revision, 2);

  const finalSave = await store.saveCreatorProject(account.token, {
    ...original, id: created.id, revision: latest.revision, name: "Latest Version"
  });
  assert.equal(finalSave.revision, 3);
});



test("creator published-world listing is authenticated, owner-scoped, and not limited by the public catalog page", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-my-worlds-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const creator = await store.register("WorldOwner", "a-long-owner-password-789");
  const stranger = await store.register("CatalogVisitor", "a-long-visitor-password-789");

  await assert.rejects(
    store.listCreatorPublishedWorlds("not-a-session"),
    (error) => error instanceof AuthError && error.code === "unauthorized" && error.status === 401
  );

  const ownWorlds = [];
  for (let index = 0; index < 5; index += 1) {
    ownWorlds.push(await store.publishWorld(creator.token, {
      name: "Owner World " + (index + 1), description: "", genre: "Obby", objects: []
    }));
  }
  const strangerWorld = await store.publishWorld(stranger.token, {
    name: "Someone Else's World", description: "", genre: "Racing", objects: []
  });

  const mine = await store.listCreatorPublishedWorlds(creator.token);
  assert.equal(mine.length, 5);
  assert.deepEqual(new Set(mine.map((world) => world.id)), new Set(ownWorlds.map((world) => world.id)));
  assert.equal(mine.some((world) => world.id === strangerWorld.id), false);
  assert.ok(mine.every((world) => world.ownerName === creator.username));
  assert.ok(mine.every((world) => Number.isInteger(world.objectCount) && world.objectCount === 0));
});


test("published world history retains prior versions and restores as a new revision", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-published-history-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const owner = await store.register("HistoryOwner", "a-long-history-password-789");
  const other = await store.register("HistoryGuest", "a-long-guest-password-789");

  const first = await store.publishWorld(owner.token, {
    name: "Original Build", description: "First version", genre: "Obby", objects: []
  });
  const second = await store.publishWorld(owner.token, {
    id: first.id, revision: first.revision, name: "Updated Build",
    description: "Second version", genre: "Racing", objects: []
  });
  const third = await store.publishWorld(owner.token, {
    id: first.id, revision: second.revision, name: "Current Build",
    description: "Third version", genre: "Adventure", objects: []
  });

  await assert.rejects(
    store.listPublishedWorldRevisions(other.token, first.id),
    (error) => error instanceof AuthError && error.code === "world_not_found" && error.status === 404
  );
  await assert.rejects(
    store.restorePublishedWorldRevision(other.token, first.id, 1, third.revision),
    (error) => error instanceof AuthError && error.code === "world_not_found" && error.status === 404
  );

  const history = await store.listPublishedWorldRevisions(owner.token, first.id);
  assert.deepEqual(history.map((version) => version.revision), [3, 2, 1]);
  assert.deepEqual(history.map((version) => version.name), ["Current Build", "Updated Build", "Original Build"]);
  assert.equal(history[0].isCurrent, true);
  assert.equal(history[1].isCurrent, false);

  await assert.rejects(
    store.restorePublishedWorldRevision(owner.token, first.id, 1, 2),
    (error) => error instanceof AuthError && error.code === "world_publish_conflict" && error.status === 409
  );

  const restored = await store.restorePublishedWorldRevision(owner.token, first.id, 1, third.revision);
  assert.equal(restored.revision, 4);
  assert.equal(restored.name, "Original Build");
  const active = await store.getPublishedWorld(first.id);
  assert.equal(active.name, "Original Build");
  assert.equal(active.revision, 4);
  const afterRestore = await store.listPublishedWorldRevisions(owner.token, first.id);
  assert.deepEqual(afterRestore.map((version) => version.revision), [4, 3, 2, 1]);
  assert.equal(afterRestore[0].isCurrent, true);
});

test("published world history keeps only the latest ten prior revisions", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-published-history-cap-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const owner = await store.register("HistoryCap", "a-long-history-cap-password-789");
  let world = await store.publishWorld(owner.token, {
    name: "Version 1", description: "", genre: "Obby", objects: []
  });
  for (let revision = 2; revision <= 13; revision += 1) {
    world = await store.publishWorld(owner.token, {
      id: world.id, revision: world.revision, name: "Version " + revision,
      description: "", genre: "Obby", objects: []
    });
  }
  const history = await store.listPublishedWorldRevisions(owner.token, world.id);
  assert.equal(history.length, 11);
  assert.equal(history[0].revision, 13);
  assert.equal(history.at(-1).revision, 3);
});

test("concurrent publishes from the same revision cannot overwrite each other", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-publish-race-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const account = await store.register("PublishRace", "a-long-publish-race-password-456");
  const original = {
    name: "Race World", description: "Concurrent publish regression", genre: "Puzzle",
    objects: [{ type: "box", name: "Start", x: 0, y: 1, z: 0, scale: 1, color: "#67dfff" }]
  };
  const created = await store.publishWorld(account.token, original);
  const attempts = await Promise.allSettled([
    store.publishWorld(account.token, { ...original, id: created.id, revision: created.revision, name: "Race Update A" }),
    store.publishWorld(account.token, { ...original, id: created.id, revision: created.revision, name: "Race Update B" })
  ]);
  assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(attempts.filter((result) => result.status === "rejected").length, 1);
  const active = await store.getPublishedWorld(created.id);
  assert.equal(active.revision, 2);
  assert.ok(["Race Update A", "Race Update B"].includes(active.name));
});

test("published world revisions reject stale devices and preserve the newest world", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-publish-revisions-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const account = await store.register("PublishPilot", "a-long-publish-password-456");
  const original = { name: "First Public Build", description: "", genre: "Obby", objects: [] };

  const created = await store.publishWorld(account.token, original);
  assert.equal(created.revision, 1);
  const firstRead = await store.getPublishedWorld(created.id);
  assert.equal(firstRead.revision, 1);

  const updated = await store.publishWorld(account.token, {
    ...original, id: created.id, revision: firstRead.revision, name: "Newer Public Build"
  });
  assert.equal(updated.revision, 2);

  await assert.rejects(
    store.publishWorld(account.token, {
      ...original, id: created.id, revision: firstRead.revision, name: "Stale Public Build"
    }),
    (error) => error instanceof AuthError && error.code === "world_publish_conflict" && error.status === 409
  );

  const latest = await store.getPublishedWorld(created.id);
  assert.equal(latest.name, "Newer Public Build");
  assert.equal(latest.revision, 2);

  const finalPublish = await store.publishWorld(account.token, {
    ...original, id: created.id, revision: latest.revision, name: "Final Public Build"
  });
  assert.equal(finalPublish.revision, 3);
});

test("failed verified-backup replacement preserves the primary database and profile", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-backup-write-rollback-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const account = await store.register("BackupWritePilot", "a-long-backup-write-password-123");
  const originalProfile = { displayName: "Stable Pilot", xp: 40 };
  await store.saveProfile(account.token, originalProfile);
  const originalDatabase = await readFile(filePath, "utf8");

  // A directory at the backup destination makes the atomic backup rename fail.
  await mkdir(filePath + ".bak");
  await assert.rejects(
    store.saveProfile(account.token, { ...originalProfile, xp: 99 }),
    (error) => error && (error.code === "EISDIR" || error.code === "ENOTEMPTY")
  );

  assert.deepEqual(await store.getProfile(account.token), originalProfile);
  assert.equal(await readFile(filePath, "utf8"), originalDatabase);
});

test("missing primary account database is restored from a valid backup", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-missing-primary-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const firstStore = createAuthStore({ filePath });
  const account = await firstStore.register("RestoreMissing", "a-long-missing-primary-password-123");
  await firstStore.saveProfile(account.token, { displayName: "Restored Pilot", xp: 88 });
  const backup = await readFile(filePath + ".bak", "utf8");
  assert.ok(JSON.parse(backup).accounts.restoremissing);
  await rm(filePath);

  const recoveredStore = createAuthStore({ filePath });
  const login = await recoveredStore.login("restoremissing", "a-long-missing-primary-password-123");
  assert.equal(login.username, "RestoreMissing");
  assert.deepEqual(await recoveredStore.getProfile(login.token), { displayName: "Restored Pilot", xp: 88 });
  assert.equal(await readFile(filePath, "utf8"), backup);
  const recoveredPrimary = await stat(filePath);
  if (process.platform !== "win32") assert.equal(recoveredPrimary.mode & 0o777, 0o600);
});

test("invalid account backup is not accepted as a recovery source", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-invalid-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const primary = "{corrupted primary";
  const backup = "{corrupted backup";
  await writeFile(filePath, primary, "utf8");
  await writeFile(filePath + ".bak", backup, "utf8");

  const store = createAuthStore({ filePath });
  await assert.rejects(store.login("MissingPilot", "a-long-test-password-123"));
  assert.equal(await readFile(filePath, "utf8"), primary);
  assert.equal(await readFile(filePath + ".bak", "utf8"), backup);
});

test("oversized account backup is rejected during recovery without being modified", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-oversized-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const oversizedBackup = JSON.stringify({ version: 1, accounts: {}, padding: "x".repeat(2048) });
  await writeFile(filePath + ".bak", oversizedBackup, "utf8");
  const store = createAuthStore({ filePath, maxDatabaseFileBytes: 1024 });

  await assert.rejects(
    store.login("BackupPilot", "a-long-test-password-123"),
    /account database exceeds the size limit/
  );
  assert.equal(await readFile(filePath + ".bak", "utf8"), oversizedBackup);
});

test("future account database versions are not silently rolled back to an older backup", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-future-primary-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const futurePrimary = JSON.stringify({ version: 2, accounts: {}, futureField: "preserve-me" });
  await writeFile(filePath, futurePrimary, "utf8");
  await writeFile(filePath + ".bak", JSON.stringify({ version: 1, accounts: {} }), "utf8");
  const store = createAuthStore({ filePath });

  await assert.rejects(
    store.login("FuturePilot", "a-long-test-password-123"),
    (error) => error.code === "unsupported_store_version"
  );
  assert.equal(await readFile(filePath, "utf8"), futurePrimary);
});

test("future account backup versions are rejected instead of being treated as recovery data", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-future-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const corruptPrimary = "{broken";
  const futureBackup = JSON.stringify({ version: 2, accounts: {}, futureField: "preserve-me" });
  await writeFile(filePath, corruptPrimary, "utf8");
  await writeFile(filePath + ".bak", futureBackup, "utf8");
  const store = createAuthStore({ filePath });

  await assert.rejects(
    store.login("FuturePilot", "a-long-test-password-123"),
    (error) => error.code === "unsupported_store_version"
  );
  assert.equal(await readFile(filePath, "utf8"), corruptPrimary);
  assert.equal(await readFile(filePath + ".bak", "utf8"), futureBackup);
});

test("legacy version-one account records receive missing collection defaults on load", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-v1-defaults-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const initialStore = createAuthStore({ filePath });
  const created = await initialStore.register("LegacyPilot", "a-long-test-password-123");

  const saved = JSON.parse(await readFile(filePath, "utf8"));
  delete saved.friendRequests;
  delete saved.roomInvites;
  delete saved.publishedWorlds;
  delete saved.creatorProjects;
  delete saved.worldReports;
  delete saved.accounts.legacypilot.friends;
  await writeFile(filePath, JSON.stringify(saved), "utf8");

  const restartedStore = createAuthStore({ filePath });
  const login = await restartedStore.login("LegacyPilot", "a-long-test-password-123");
  assert.equal(login.username, created.username);
  assert.deepEqual(await restartedStore.listFriends(login.token), {
    friends: [],
    incoming: [],
    outgoing: []
  });

  await restartedStore.saveProfile(login.token, { displayName: "Legacy Pilot" });
  const normalized = JSON.parse(await readFile(filePath, "utf8"));
  assert.equal(normalized.version, 1);
  assert.deepEqual(normalized.friendRequests, []);
  assert.deepEqual(normalized.roomInvites, []);
  assert.deepEqual(normalized.publishedWorlds, []);
  assert.deepEqual(normalized.creatorProjects, []);
  assert.deepEqual(normalized.worldReports, []);
  assert.deepEqual(normalized.accounts.legacypilot.friends, []);
});

test("concurrent profile saves persist the final update without losing account data", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-concurrent-profile-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const account = await store.register("ProfileRace", "a-long-profile-password-123");

  const firstProfile = { displayName: "First update", xp: 120, settings: { sound: true } };
  const finalProfile = { displayName: "Final update", xp: 240, settings: { sound: false } };
  await Promise.all([
    store.saveProfile(account.token, firstProfile),
    store.saveProfile(account.token, finalProfile)
  ]);

  assert.deepEqual(await store.getProfile(account.token), finalProfile);
  const persisted = JSON.parse(await readFile(filePath, "utf8"));
  assert.deepEqual(persisted.accounts.profilerace.profile, finalProfile);
  assert.equal(persisted.accounts.profilerace.id, (await store.getAccount(account.token)).id);
});

test("account database snapshots are private regular files", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-private-file-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  await store.register("PrivatePilot", "a-long-test-password-456");
  const details = await stat(filePath);
  assert.equal(details.isFile(), true);
  if (process.platform !== "win32") assert.equal(details.mode & 0o777, 0o600);
});

test("account primary and verified backup snapshots keep private permissions", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-private-backup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const account = await store.register("PrivateBackup", "a-long-private-backup-password-123");
  await store.saveProfile(account.token, { displayName: "Private Backup Pilot" });

  const primary = await stat(filePath);
  const backup = await stat(filePath + ".bak");
  assert.equal(primary.isFile(), true);
  assert.equal(backup.isFile(), true);
  if (process.platform !== "win32") {
    assert.equal(primary.mode & 0o777, 0o600);
    assert.equal(backup.mode & 0o777, 0o600);
  }
});

test("failed profile persistence does not poison the shared account mutation queue", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-profile-queue-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });
  const sender = await store.register("ProfileQueueA", "a-long-profile-queue-password-123");
  await store.register("ProfileQueueB", "a-long-profile-queue-password-123");

  await rename(filePath, filePath + ".backup");
  await mkdir(filePath);
  await assert.rejects(store.saveProfile(sender.token, { displayName: "Unsaved" }));

  await rm(filePath, { recursive: true, force: true });
  await rename(filePath + ".backup", filePath);
  await store.requestFriend(sender.token, "ProfileQueueB");

  const friends = await store.listFriends(sender.token);
  assert.equal(friends.outgoing.length, 1);
  assert.equal(await store.getProfile(sender.token), null);
});

test("concurrent registrations preserve every account in the durable database", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-register-queue-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "accounts.json");
  const store = createAuthStore({ filePath });

  const accounts = await Promise.all([
    store.register("QueuePilotA", "a-long-queue-password-123"),
    store.register("QueuePilotB", "a-long-queue-password-456"),
    store.register("QueuePilotC", "a-long-queue-password-789")
  ]);
  assert.deepEqual(accounts.map((account) => account.username), ["QueuePilotA", "QueuePilotB", "QueuePilotC"]);

  const restartedStore = createAuthStore({ filePath });
  for (const [username, password] of [
    ["QueuePilotA", "a-long-queue-password-123"],
    ["QueuePilotB", "a-long-queue-password-456"],
    ["QueuePilotC", "a-long-queue-password-789"]
  ]) {
    const login = await restartedStore.login(username, password);
    assert.equal(login.username, username);
  }
});

test("friend requests and published-world timestamps use the injected clock", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-auth-clock-records-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const timestamp = 1_800_000_123_456;
  const expected = new Date(timestamp).toISOString();
  const store = createAuthStore({
    filePath: join(directory, "accounts.json"),
    clock: () => timestamp
  });
  const creator = await store.register("ClockCreator", "a-long-clock-creator-password-123");
  const friend = await store.register("ClockFriend", "a-long-clock-friend-password-123");

  const request = await store.requestFriend(creator.token, "ClockFriend");
  assert.equal(request.createdAt, expected);

  const published = await store.publishWorld(creator.token, {
    name: "Clock Garden",
    description: "Timestamp regression",
    genre: "Sandbox",
    objects: []
  });
  assert.equal(published.publishedAt, expected);
  assert.equal(published.updatedAt, expected);

  const persisted = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8"));
  assert.equal(persisted.friendRequests[0].createdAt, expected);
  assert.equal(persisted.publishedWorlds[0].publishedAt, expected);
  assert.equal(persisted.publishedWorlds[0].updatedAt, expected);
  assert.equal((await store.listFriends(friend.token)).incoming[0].createdAt, expected);
});


test("password changes verify the current password and revoke every active account session", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-password-change-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const first = await store.register("PasswordPilot", "a-long-original-password-123");
  const second = await store.login("PasswordPilot", "a-long-original-password-123");

  await assert.rejects(
    store.changePassword(first.token, "not-the-current-password", "a-long-replacement-password-456"),
    (error) => error instanceof AuthError && error.code === "invalid_credentials" && error.status === 401
  );
  assert.equal((await store.getAccount(first.token)).username, "PasswordPilot");
  assert.equal((await store.getAccount(second.token)).username, "PasswordPilot");

  await assert.rejects(
    store.changePassword(first.token, "a-long-original-password-123", "short"),
    (error) => error instanceof AuthError && error.code === "invalid_password"
  );
  const changed = await store.changePassword(first.token, "a-long-original-password-123", "a-long-replacement-password-456");
  assert.deepEqual(changed, { changed: true, sessionsRevoked: true });
  assert.equal(await store.getAccount(first.token), null);
  assert.equal(await store.getAccount(second.token), null);
  await assert.rejects(store.login("PasswordPilot", "a-long-original-password-123"), (error) => error.code === "invalid_credentials");
  const replacement = await store.login("PasswordPilot", "a-long-replacement-password-456");
  assert.equal(replacement.username, "PasswordPilot");
});


test("accounts can revoke one selected session without exposing bearer tokens", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-revoke-one-session-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const current = await store.register("OneSessionOwner", "a-long-session-owner-password-123");
  const other = await store.login("OneSessionOwner", "a-long-session-owner-password-123");
  const inventory = await store.listAccountSessions(current.token);
  const target = inventory.find((session) => !session.current);
  assert.ok(target?.id);
  assert.equal(JSON.stringify(inventory).includes(current.token), false);
  assert.equal(JSON.stringify(inventory).includes(other.token), false);
  assert.deepEqual(await store.revokeAccountSession(current.token, target.id), { revoked: true });
  assert.equal((await store.getAccount(current.token)).username, "OneSessionOwner");
  assert.equal(await store.getAccount(other.token), null);
  await assert.rejects(store.revokeAccountSession(current.token, inventory.find((session) => session.current).id),
    (error) => error instanceof AuthError && error.code === "current_session_protected");
  await assert.rejects(store.revokeAccountSession(current.token, target.id),
    (error) => error instanceof AuthError && error.code === "session_not_found");
});

test("accounts can revoke other sessions while keeping the current session active", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-revoke-sessions-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const first = await store.register("SessionOwner", "a-long-session-owner-password-123");
  const second = await store.login("SessionOwner", "a-long-session-owner-password-123");
  const unrelated = await store.register("OtherOwner", "a-long-other-owner-password-123");

  assert.deepEqual(await store.revokeOtherSessions(first.token), { revoked: 1 });
  assert.equal((await store.getAccount(first.token)).username, "SessionOwner");
  assert.equal(await store.getAccount(second.token), null);
  assert.equal((await store.getAccount(unrelated.token)).username, "OtherOwner");
  await assert.rejects(store.revokeOtherSessions(second.token), (error) =>
    error instanceof AuthError && error.code === "unauthorized" && error.status === 401
  );
});

test("account deletion verifies password, removes associated data and revokes sessions", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-account-delete-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json") });
  const owner = await store.register("DeletePilot", "a-long-delete-password-123");
  const second = await store.login("DeletePilot", "a-long-delete-password-123");
  const friend = await store.register("DeleteFriend", "a-long-friend-password-123");
  await store.requestFriend(owner.token, "DeleteFriend");
  await store.saveProfile(owner.token, { displayName: "Pilot" });
  await store.saveCreatorProject(owner.token, { name: "Private Draft", objects: [] });
  const world = await store.publishWorld(owner.token, { name: "Public World", description: "", genre: "Sandbox", objects: [] });
  await store.reportPublishedWorld(friend.token, world.id, "broken");
  await assert.rejects(store.deleteAccount(owner.token, "wrong-password"), (error) => error instanceof AuthError && error.code === "invalid_credentials" && error.status === 401);
  const result = await store.deleteAccount(owner.token, "a-long-delete-password-123");
  assert.deepEqual(result, { deleted: true, sessionsRevoked: 2 });
  assert.equal(await store.getAccount(owner.token), null);
  assert.equal(await store.getAccount(second.token), null);
  assert.equal((await store.exportAccountData(friend.token)).social.incomingFriendRequests.length, 0);
  const db = JSON.parse(await readFile(join(directory, "accounts.json"), "utf8"));
  assert.equal(Object.hasOwn(db.accounts, "deletepilot"), false);
  assert.equal(db.creatorProjects.length, 0); assert.equal(db.publishedWorlds.length, 0); assert.equal(db.worldReports.length, 0);
  assert.deepEqual(db.accounts.deletefriend.friends, []);
});

test("configured admin accounts cannot self-delete", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quanta-admin-delete-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAuthStore({ filePath: join(directory, "accounts.json"), adminUsernames: "DeleteAdmin" });
  const admin = await store.register("DeleteAdmin", "a-long-admin-password-123");
  await assert.rejects(store.deleteAccount(admin.token, "a-long-admin-password-123"), (error) => error instanceof AuthError && error.code === "admin_account_protected" && error.status === 403);
  assert.equal((await store.getAccount(admin.token)).username, "DeleteAdmin");
});