import test from "node:test";
import assert from "node:assert/strict";
import { findSpawnHeight, clampPlayCameraDistance } from "../src/creator-physics.js";
import { normalizeGameSettings, DEFAULT_GAME_SETTINGS } from "../src/game-settings.js";
import { AVATAR_IDS, normalizeAvatar, isKnownAvatar, pickRandomAvatar } from "../src/avatar-catalog.js";
import { normalizePlaytestStats, updatePlaytestStats } from "../src/creator-progress.js";

test("spawn placement chooses the closest overlapping platform within its vertical window", () => {
  const platforms = [
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, top: 1 },
    { minX: -2, maxX: 2, minZ: -2, maxZ: 2, top: 4 },
    { minX: 5, maxX: 8, minZ: 5, maxZ: 8, top: 2 }
  ];
  assert.equal(findSpawnHeight(0, 0, 3.6, platforms), 4);
  assert.equal(findSpawnHeight(0, 0, 1.2, platforms), 1);
  assert.equal(findSpawnHeight(6, 6, 2, platforms), 2);
});

test("spawn placement safely ignores invalid coordinates and malformed platforms", () => {
  assert.equal(findSpawnHeight(Number.NaN, 0, 1, []), 0);
  assert.equal(findSpawnHeight(0, 0, 1, [
    null,
    { minX: 4, maxX: -4, minZ: -1, maxZ: 1, top: 1 },
    { minX: -1, maxX: 1, minZ: -1, maxZ: 1, top: Number.POSITIVE_INFINITY }
  ]), 0);
  assert.equal(findSpawnHeight(0, 0, 1, [{ minX: -1, maxX: 1, minZ: -1, maxZ: 1, top: 5 }], { maxVerticalDistance: 1 }), 0);
});

test("playtest camera distance stays within safe bounds and uses a fallback for invalid input", () => {
  assert.equal(clampPlayCameraDistance(1), 4);
  assert.equal(clampPlayCameraDistance(8), 8);
  assert.equal(clampPlayCameraDistance(30), 14);
  assert.equal(clampPlayCameraDistance(Number.NaN), 7);
  assert.equal(clampPlayCameraDistance(8, { minimum: 2, maximum: 3, fallback: 4 }), 7);
});

test("game settings normalize unknown values without mutating the defaults", () => {
  assert.deepEqual(normalizeGameSettings(null), { ...DEFAULT_GAME_SETTINGS });
  assert.deepEqual(normalizeGameSettings(["high"]), { ...DEFAULT_GAME_SETTINGS });
  assert.deepEqual(DEFAULT_GAME_SETTINGS, { cameraSensitivity: 1, quality: "high", sound: true });
});

test("game settings clamp sensitivity and validate quality and sound", () => {
  assert.deepEqual(normalizeGameSettings({ cameraSensitivity: 9, quality: "performance", sound: false }), {
    cameraSensitivity: 1.8, quality: "performance", sound: false
  });
  assert.deepEqual(normalizeGameSettings({ cameraSensitivity: -2, quality: "ultra", sound: "false" }), {
    cameraSensitivity: 0.5, quality: "high", sound: true
  });
  assert.equal(normalizeGameSettings({ cameraSensitivity: "1.25" }).cameraSensitivity, 1.25);
});

test("avatar catalog IDs are unique and unknown avatars normalize to Explorer", () => {
  assert.equal(new Set(AVATAR_IDS).size, AVATAR_IDS.length);
  assert.equal(AVATAR_IDS.length, 12);
  assert.equal(isKnownAvatar(AVATAR_IDS[0]), true);
  assert.equal(isKnownAvatar("not-an-avatar"), false);
  assert.equal(normalizeAvatar("not-an-avatar"), "🧑‍🚀");
  assert.equal(normalizeAvatar(AVATAR_IDS[2]), AVATAR_IDS[2]);
});

test("Surprise Me never repeats the current avatar and clamps random input", () => {
  const current = AVATAR_IDS[0];
  assert.notEqual(pickRandomAvatar(current, () => 0), current);
  assert.notEqual(pickRandomAvatar(current, () => 1), current);
  assert.equal(pickRandomAvatar("unknown", () => 0), AVATAR_IDS[0]);
  assert.equal(pickRandomAvatar(current, () => Number.NaN), AVATAR_IDS[1]);
  assert.equal(pickRandomAvatar(current, "not a function"), AVATAR_IDS[1]);
});

test("playtest records create first completion and preserve a personal best", () => {
  const first = updatePlaytestStats({}, "obby-1", 42.5, 3, "2026-12-29T10:00:00.000Z");
  assert.equal(first.isBest, true);
  assert.deepEqual(first.record, {
    bestTime: 42.5, lastTime: 42.5, starsCollected: 3, bestStars: 3, completions: 1,
    completedAt: "2026-12-29T10:00:00.000Z"
  });

  const slower = updatePlaytestStats(first.records, "obby-1", 50, 4, "2026-12-29T10:05:00.000Z");
  assert.equal(slower.isBest, false);
  assert.equal(slower.record.bestTime, 42.5);
  assert.equal(slower.record.lastTime, 50);
  assert.equal(slower.record.starsCollected, 4);
  assert.equal(slower.record.bestStars, 4);
  assert.equal(slower.record.completions, 2);

  const faster = updatePlaytestStats(slower.records, "obby-1", 39.75, 2, "2026-12-29T10:10:00.000Z");
  assert.equal(faster.isBest, true);
  assert.equal(faster.record.bestTime, 39.75);
  assert.equal(faster.record.bestStars, 4);
});

test("playtest stats read older records and discard malformed entries", () => {
  const normalized = normalizePlaytestStats({
    legacy: { bestTime: 60, lastTime: 62, starsCollected: 2, completedAt: "2026-12-28T00:00:00.000Z" },
    invalid: { bestTime: -1, lastTime: Number.NaN, starsCollected: 999 },
    array: []
  });
  assert.equal(normalized.legacy.bestTime, 60);
  assert.equal(normalized.legacy.completions, 1);
  assert.equal(Object.hasOwn(normalized, "invalid"), false);
  assert.equal(Object.hasOwn(normalized, "array"), false);
});

test("playtest stats remain bounded to the most recent 200 projects", () => {
  const records = {};
  for (let index = 0; index < 205; index += 1) {
    const day = String(index + 1).padStart(2, "0");
    records["project-" + index] = {
      bestTime: 100 + index, lastTime: 100 + index, starsCollected: 1, bestStars: 1,
      completions: 1, completedAt: new Date(Date.UTC(2026, 0, 1 + index)).toISOString()
    };
  }
  const normalized = normalizePlaytestStats(records);
  assert.equal(Object.keys(normalized).length, 200);
  assert.equal(Object.hasOwn(normalized, "project-204"), true);
  assert.equal(Object.hasOwn(normalized, "project-0"), false);
});

test("playtest record updates reject invalid IDs, times, and star counts", () => {
  assert.throws(() => updatePlaytestStats({}, "", 10, 1), TypeError);
  assert.throws(() => updatePlaytestStats({}, "world", -1, 1), RangeError);
  assert.throws(() => updatePlaytestStats({}, "world", 10, 1.5), RangeError);
  assert.throws(() => updatePlaytestStats({}, "world", 10, 121), RangeError);
});
