import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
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
