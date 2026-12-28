import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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

const mainSource = await readFile(new URL("../../src/main.js", import.meta.url), "utf8");
const indexSource = await readFile(new URL("../../index.html", import.meta.url), "utf8");

test("Discover and in-game settings controls share an accessible settings panel", () => {
  assert.match(indexSource, /id="settingsTab"/);
  assert.match(mainSource, /hubSettingsToggle\.addEventListener\(/);
  assert.match(mainSource, /settingsToggle\.addEventListener\(/);
  assert.match(mainSource, /role\x27,\x27region\x27\).*aria-label\x27,\x27Game settings\x27/);
  assert.match(mainSource, /RESET SETTINGS/);
  assert.match(mainSource, /event\.key===\x27Escape\x27&&settingsPanel\.style\.display!==\x27none\x27/);
  assert.match(mainSource, /updateSettingLabels\(\);applyGraphicsMode\(\)/);
});
