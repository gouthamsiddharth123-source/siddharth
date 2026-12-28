import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { AVATAR_IDS, AVATAR_OPTIONS, isKnownAvatar, normalizeAvatar, pickRandomAvatar } from "../../src/avatar-catalog.js";

const mainSource = await readFile(new URL("../../src/main.js", import.meta.url), "utf8");
const indexSource = await readFile(new URL("../../index.html", import.meta.url), "utf8");

test("Avatar Studio picker, save sync, and Plus shortcut are wired into the app", () => {
  assert.match(mainSource, /avatarChoices\.forEach\(/);
  assert.match(mainSource, /pickRandomAvatar\(selectedAvatar\)/);
  assert.match(mainSource, /savePlayerProfile\(\);scheduleCloudProfileSync\(\);updatePlayerProfileUI\(\)/);
  assert.match(indexSource, /id="openAvatarStudioFromPlus"/);
  assert.match(mainSource, /#openAvatarStudioFromPlus/);
});

test("avatar catalog has twelve unique, labelled choices", () => {
  assert.equal(AVATAR_OPTIONS.length, 12);
  assert.equal(new Set(AVATAR_IDS).size, 12);
  assert.ok(AVATAR_OPTIONS.every((option) => option.label.length > 0 && AVATAR_IDS.includes(option.emoji)));
});

test("all catalogue avatars are accepted for local, backup and cloud profile validation", () => {
  for (const avatar of AVATAR_IDS) assert.equal(isKnownAvatar(avatar), true);
});

test("unknown and non-string avatar values are rejected and normalize safely", () => {
  for (const value of ["guest-avatar", "", null, 123, {}, undefined]) {
    assert.equal(isKnownAvatar(value), false);
    assert.equal(normalizeAvatar(value), "🧑‍🚀");
  }
});

test("avatar options are immutable", () => {
  assert.equal(Object.isFrozen(AVATAR_OPTIONS), true);
  assert.ok(AVATAR_OPTIONS.every(Object.isFrozen));
  assert.equal(Object.isFrozen(AVATAR_IDS), true);
});

test("random avatar selection always chooses a known option different from the current avatar", () => {
  for (const current of AVATAR_IDS) {
    const first = pickRandomAvatar(current, () => 0);
    const last = pickRandomAvatar(current, () => 1);
    assert.ok(AVATAR_IDS.includes(first));
    assert.ok(AVATAR_IDS.includes(last));
    assert.notEqual(first, current);
    assert.notEqual(last, current);
  }
});

test("random avatar selection safely handles invalid random values and unknown current avatars", () => {
  assert.equal(pickRandomAvatar("unknown", () => 0), AVATAR_IDS[0]);
  assert.equal(pickRandomAvatar("🧑‍🚀", () => Number.NaN), AVATAR_IDS[1]);
  assert.ok(AVATAR_IDS.includes(pickRandomAvatar("🧑‍🚀", "not a function")));
});
