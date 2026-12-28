import test from "node:test";
import assert from "node:assert/strict";
import { AVATAR_IDS, AVATAR_OPTIONS, isKnownAvatar, normalizeAvatar } from "../../src/avatar-catalog.js";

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
