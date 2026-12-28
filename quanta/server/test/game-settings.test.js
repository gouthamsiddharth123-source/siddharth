import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_GAME_SETTINGS, normalizeGameSettings } from "../../src/game-settings.js";

test("game settings use stable defaults for missing or malformed preferences", () => {
  assert.deepEqual(normalizeGameSettings(null), DEFAULT_GAME_SETTINGS);
  assert.deepEqual(normalizeGameSettings([]), DEFAULT_GAME_SETTINGS);
  assert.deepEqual(normalizeGameSettings("high"), DEFAULT_GAME_SETTINGS);
  assert.deepEqual(normalizeGameSettings({}), DEFAULT_GAME_SETTINGS);
});

test("game settings preserve valid user preferences", () => {
  assert.deepEqual(normalizeGameSettings({
    cameraSensitivity: 1.4,
    quality: "performance",
    sound: false
  }), {
    cameraSensitivity: 1.4,
    quality: "performance",
    sound: false
  });
});

test("camera sensitivity is clamped to the supported range", () => {
  assert.equal(normalizeGameSettings({ cameraSensitivity: -20 }).cameraSensitivity, 0.5);
  assert.equal(normalizeGameSettings({ cameraSensitivity: 9 }).cameraSensitivity, 1.8);
});

test("invalid settings values fall back safely", () => {
  const value = normalizeGameSettings({
    cameraSensitivity: Number.NaN,
    quality: "ultra",
    sound: "off"
  });
  assert.deepEqual(value, DEFAULT_GAME_SETTINGS);
});
