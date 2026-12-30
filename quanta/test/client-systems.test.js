import test from "node:test";
import assert from "node:assert/strict";
import { findSpawnHeight, clampPlayCameraDistance } from "../src/creator-physics.js";
import { normalizeGameSettings, DEFAULT_GAME_SETTINGS } from "../src/game-settings.js";
import { AVATAR_IDS, normalizeAvatar, isKnownAvatar, pickRandomAvatar } from "../src/avatar-catalog.js";
import { normalizePlaytestStats, updatePlaytestStats } from "../src/creator-progress.js";
import { createHistory } from "../src/creator-history.js";
import { createPastedDescriptor } from "../src/creator-clipboard.js";
import { clampGroupTranslation } from "../src/creator-selection.js";
import { traceTerrainCells, expandTerrainBrushCells, sculptTerrainHeights, computeTerrainCornerHeights } from "../src/terrain-brush.js";
import { normalizeAtmosphere, ATMOSPHERE_PRESETS } from "../src/creator-atmosphere.js";
import { createOperationGate } from "../src/creator-operations.js";
import { filterCreatorWorlds, summarizeCreatorWorlds, removeCreatorWorld } from "../src/creator-worlds.js";
import { validateWorldForPublishing, validatePlaytestEvidence } from "../src/creator-publish-checks.js";
import { analyzeWorldPerformance } from "../src/creator-performance.js";
import { validateCreatorImport, serializeCreatorProject, validateCreatorDraftList, validateCreatorCloudDraft } from "../src/creator-import.js";
import { getDeviceRenderProfile } from "../src/device-performance.js";
import { getJoystickDirections } from "../src/mobile-joystick.js";
import { getCameraDragDelta } from "../src/mobile-camera.js";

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

test("game settings use the default sensitivity for blank and non-numeric values", () => {
  for (const cameraSensitivity of [null, "", "   ", true, false, {}, []]) {
    assert.equal(
      normalizeGameSettings({ cameraSensitivity }).cameraSensitivity,
      DEFAULT_GAME_SETTINGS.cameraSensitivity
    );
  }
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

test("playtest completion count saturates instead of resetting at its storage limit", () => {
  const records = {
    marathon: {
      bestTime: 100,
      lastTime: 100,
      starsCollected: 2,
      bestStars: 2,
      completions: 1000000,
      completedAt: "2026-12-29T10:00:00.000Z"
    }
  };
  const result = updatePlaytestStats(records, "marathon", 99, 3, "2026-12-30T10:00:00.000Z");
  assert.equal(result.record.completions, 1000000);
  assert.equal(result.record.bestTime, 99);
  assert.equal(result.record.bestStars, 3);
});

test("playtest record updates reject invalid IDs, times, and star counts", () => {
  assert.throws(() => updatePlaytestStats({}, "", 10, 1), TypeError);
  assert.throws(() => updatePlaytestStats({}, "world", -1, 1), RangeError);
  assert.throws(() => updatePlaytestStats({}, "world", 10, 1.5), RangeError);
  assert.throws(() => updatePlaytestStats({}, "world", 10, 121), RangeError);
});


test("Creator Studio history supports undo and redo without sharing mutable snapshots", () => {
  const history = createHistory(3);
  const first = { name: "First", objects: [{ type: "box", x: 0 }] };
  const second = { name: "Second", objects: [{ type: "box", x: 1 }] };
  const third = { name: "Third", objects: [{ type: "box", x: 2 }] };

  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
  history.record(first);
  history.record(second);
  assert.equal(history.canUndo, true);
  const undone = history.undo(third);
  assert.deepEqual(undone, second);
  assert.equal(history.canRedo, true);
  undone.objects[0].x = 99;
  assert.deepEqual(history.redo(second), third);
  assert.equal(history.canRedo, false);
  assert.deepEqual(history.undo(third), second);
  assert.deepEqual(history.undo(second), first);
  assert.equal(history.canUndo, false);
});

test("Creator Studio history ignores duplicate snapshots and caps its undo depth", () => {
  const history = createHistory(2);
  history.record({ value: 1 });
  assert.equal(history.record({ value: 1 }), false);
  history.record({ value: 2 });
  history.record({ value: 3 });
  assert.equal(history.undoCount, 2);
  assert.deepEqual(history.undo({ value: 4 }), { value: 3 });
  assert.deepEqual(history.undo({ value: 3 }), { value: 2 });
  assert.equal(history.canUndo, false);
  history.record({ value: 5 });
  assert.equal(history.canRedo, false);
  history.clear();
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
});

test("Creator Studio history rejects non-JSON snapshots without damaging undo or redo", () => {
  const history = createHistory();
  history.record({ value: "saved" });
  const circular = {};
  circular.self = circular;
  assert.equal(history.record(circular), false);
  assert.equal(history.record({ value: 1n }), false);
  assert.equal(history.record(undefined), false);
  assert.equal(history.undoCount, 1);
  assert.equal(history.undo(circular), null);
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);
  assert.deepEqual(history.undo({ value: "current" }), { value: "saved" });
  assert.equal(history.redo(circular), null);
  assert.equal(history.canRedo, true);
});

test("Creator Studio history rejects nested values that JSON would silently alter", () => {
  const history = createHistory();
  const invalidValues = [
    { nested: undefined },
    { nested: Number.NaN },
    { nested: Number.POSITIVE_INFINITY },
    { nested: () => "not JSON" },
    { nested: Symbol("not JSON") },
    { nested: new Date("2026-12-30T00:00:00.000Z") },
    { nested: new Map([["key", "value"]]) },
    { nested: [undefined] }
  ];

  history.record({ value: "stable" });
  for (const value of invalidValues) {
    assert.equal(history.record(value), false);
  }

  const sparse = [];
  sparse.length = 1;
  assert.equal(history.record({ nested: sparse }), false);
  const hiddenObjectProperty = {};
  Object.defineProperty(hiddenObjectProperty, "secret", { value: "not serialized" });
  assert.equal(history.record({ nested: hiddenObjectProperty }), false);
  const hiddenArrayProperty = [];
  Object.defineProperty(hiddenArrayProperty, "metadata", { value: "not serialized" });
  assert.equal(history.record({ nested: hiddenArrayProperty }), false);
  const circular = {};
  circular.self = circular;
  assert.equal(history.record({ nested: circular }), false);

  assert.equal(history.undoCount, 1);
  assert.deepEqual(history.undo({ value: "current" }), { value: "stable" });
});

test("Creator Studio history enforces a valid bounded history size", () => {
  const history = createHistory(0);
  history.record({ value: "before" });
  history.record({ value: "after" });
  assert.equal(history.undoCount, 1);
  const fallback = createHistory("untrusted");
  fallback.record({ value: 1 });
  assert.equal(fallback.undoCount, 1);
});


test("Creator Studio undo and redo preserve world name, description, and genre edits", () => {
  const history = createHistory();
  const before = {
    id: "world-1",
    name: "Crystal Run",
    description: "A short adventure",
    genre: "Adventure",
    objects: [{ id: "part-1", type: "box", x: 0, y: 1, z: 0 }]
  };
  const after = {
    ...before,
    name: "Crystal Puzzle",
    description: "Find the key and unlock the gate",
    genre: "Puzzle"
  };
  history.record(before);
  assert.deepEqual(history.undo(after), before);
  assert.deepEqual(history.redo(before), after);
});


test("Creator Studio copy and paste makes a new object without mutating the source", () => {
  const source = {
    id: "source-1", type: "box", name: "Bridge", x: 4, y: 2, z: -3,
    scale: 2, rotationY: 45, color: "#67dfff"
  };
  const pasted = createPastedDescriptor(source, { createId: () => "copy-1" });
  assert.deepEqual(pasted, {
    id: "copy-1", type: "box", name: "Bridge Copy", x: 5.5, y: 2, z: -3,
    scale: 2, rotationY: 45, color: "#67dfff"
  });
  assert.equal(source.id, "source-1");
  assert.equal(source.name, "Bridge");
  assert.equal(source.x, 4);
});

test("Creator Studio paste clamps copied objects to editor bounds and handles long names", () => {
  const pasted = createPastedDescriptor({
    id: "source", type: "key", name: "An Extremely Long Object Name", x: 40, y: 1,
    z: 0, scale: 1, color: "#ffe36b"
  }, { createId: () => "pasted", offset: 5 });
  assert.equal(pasted.x, 40);
  assert.equal(pasted.name.length, 28);
  assert.equal(pasted.id, "pasted");
});

test("Creator Studio paste applies custom bounds consistently to all source axes", () => {
  const source = { type: "box", color: "#ffffff", x: 8, y: 9, z: -10, scale: 1 };
  const pasted = createPastedDescriptor(source, {
    createId: () => "bounded-copy",
    offset: 5,
    bounds: 10
  });
  assert.equal(pasted.x, 10);
  assert.equal(pasted.y, 9);
  assert.equal(pasted.z, -10);
  assert.equal(createPastedDescriptor({ ...source, y: 11 }, { bounds: 10 }), null);
  assert.equal(createPastedDescriptor({ ...source, z: 11 }, { bounds: 10 }), null);
  assert.equal(createPastedDescriptor({ ...source, x: 11 }, { bounds: 10 }), null);
  const larger = createPastedDescriptor({ ...source, x: 60, z: 70 }, {
    createId: () => "large-bounds-copy",
    offset: 1,
    bounds: 80
  });
  assert.equal(larger.x, 61);
  assert.equal(larger.z, 70);
});

test("Creator Studio copy and paste rejects invalid descriptors or options", () => {
  assert.equal(createPastedDescriptor(null), null);
  assert.equal(createPastedDescriptor([]), null);
  assert.equal(createPastedDescriptor({ type: "box", color: "#fff", x: 0, y: 0, z: 0, scale: 1 }), null);
  assert.equal(createPastedDescriptor({ type: "box", color: "#ffffff", x: Number.NaN, y: 0, z: 0, scale: 1 }), null);
  assert.equal(createPastedDescriptor({ type: "script", color: "#ffffff", x: 0, y: 0, z: 0, scale: 1 }), null);
  assert.equal(createPastedDescriptor({ type: "door", color: "red", x: 0, y: 0, z: 0, scale: 1 }), null);
  assert.equal(createPastedDescriptor({ type: "box", color: "#ffffff", x: 0, y: 0, z: 0, scale: 20 }), null);
  assert.equal(createPastedDescriptor({ type: "box", color: "#ffffff", x: 0, y: 0, z: 0, scale: 1 }, { offset: Number.NaN }), null);
});


test("group translation preserves spacing and applies one shared delta", () => {
  const group = [{ x: -4, y: 2, z: 3 }, { x: 5, y: 6, z: -2 }];
  const delta = clampGroupTranslation(group, { x: 2, y: -1, z: 4 });
  assert.deepEqual(delta, { x: 2, y: -1, z: 4 });
  const moved = group.map(item => ({
    x: item.x + delta.x, y: item.y + delta.y, z: item.z + delta.z
  }));
  assert.equal(moved[1].x - moved[0].x, group[1].x - group[0].x);
  assert.equal(moved[1].y - moved[0].y, group[1].y - group[0].y);
  assert.equal(moved[1].z - moved[0].z, group[1].z - group[0].z);
});

test("group translation clamps once so every selected object stays inside build bounds", () => {
  const group = [{ x: 39, y: 3, z: 0 }, { x: -39, y: 5, z: 2 }];
  assert.deepEqual(
    clampGroupTranslation(group, { x: 5, y: -4, z: 42 }),
    { x: 1, y: -3, z: 38 }
  );
});

test("group translation rejects empty, malformed, and impossible groups", () => {
  assert.equal(clampGroupTranslation([], { x: 1, y: 0, z: 0 }), null);
  assert.equal(clampGroupTranslation([{ x: 0, y: 0, z: 0 }], { x: NaN, y: 0, z: 0 }), null);
  assert.equal(clampGroupTranslation([{ x: 0, y: 0, z: 0 }], { x: 1, y: 0, z: 0 }, { horizontalBound: 0 }), null);
  assert.equal(clampGroupTranslation([{ x: 0, y: 41, z: 0 }], { x: 1, y: 0, z: 0 }), null);
});


test("terrain brush traces a continuous diagonal grid path", () => {
  assert.deepEqual(traceTerrainCells({ x: 0, z: 0 }, { x: 3, z: 3 }), [
    { x: 0, z: 0 }, { x: 1, z: 1 }, { x: 2, z: 2 }, { x: 3, z: 3 }
  ]);
});

test("terrain brush includes endpoints and avoids duplicate cells on repeated samples", () => {
  const cells = traceTerrainCells({ x: 2, z: -1 }, { x: 2, z: -1 });
  assert.deepEqual(cells, [{ x: 2, z: -1 }]);
  assert.deepEqual(traceTerrainCells({ x: 0, z: 0 }, { x: 4, z: 0 }).at(-1), { x: 4, z: 0 });
});

test("terrain brush clamps cells to editable world bounds and caps path length", () => {
  const cells = traceTerrainCells({ x: -100, z: -100 }, { x: 100, z: 100 }, { maxCells: 5 });
  assert.equal(cells.length, 5);
  assert.deepEqual(cells[0], { x: -40, z: -40 });
  assert.ok(cells.every(cell => cell.x >= -40 && cell.x <= 40 && cell.z >= -40 && cell.z <= 40));
});

test("terrain brush rejects fractional world bounds to preserve integer grid alignment", () => {
  assert.deepEqual(traceTerrainCells({ x: 0, z: 0 }, { x: 1, z: 1 }, { min: -1.5, max: 1.5 }), []);
  assert.deepEqual(expandTerrainBrushCells([{ x: 0, z: 0 }], 1, { min: -1.5, max: 1.5 }), []);
});

test("terrain brush rejects malformed points and options", () => {
  assert.deepEqual(traceTerrainCells(null, { x: 0, z: 0 }), []);
  assert.deepEqual(traceTerrainCells({ x: 0, z: 0 }, { x: NaN, z: 2 }), []);
  assert.deepEqual(traceTerrainCells({ x: 0, z: 0 }, { x: 1, z: 1 }, { min: 4, max: 2 }), []);
  assert.deepEqual(traceTerrainCells({ x: 0, z: 0 }, { x: 1, z: 1 }, { maxCells: 0 }), []);
});


test("terrain brush radius expands paths into unique square stamps", () => {
  assert.deepEqual(expandTerrainBrushCells([{ x: 0, z: 0 }], 1), [
    { x: -1, z: -1 }, { x: -1, z: 0 }, { x: -1, z: 1 },
    { x: 0, z: -1 }, { x: 0, z: 0 }, { x: 0, z: 1 },
    { x: 1, z: -1 }, { x: 1, z: 0 }, { x: 1, z: 1 }
  ]);
  const expanded = expandTerrainBrushCells([{ x: 0, z: 0 }, { x: 1, z: 0 }], 1);
  assert.equal(expanded.length, 12);
  assert.equal(new Set(expanded.map(cell => cell.x + "," + cell.z)).size, 12);
});

test("terrain brush radius respects world bounds, output limits, and invalid sizes", () => {
  const edge = expandTerrainBrushCells([{ x: 40, z: 40 }], 2);
  assert.ok(edge.every(cell => cell.x <= 40 && cell.z <= 40));
  assert.equal(expandTerrainBrushCells([{ x: 0, z: 0 }], 3, { maxCells: 4 }).length, 4);
  assert.deepEqual(expandTerrainBrushCells([{ x: 0, z: 0 }], 7), []);
  assert.deepEqual(expandTerrainBrushCells(null, 1), []);
  assert.deepEqual(expandTerrainBrushCells([{ x: 0, z: 0 }], 1, { maxCells: 0.5 }), []);
  assert.deepEqual(traceTerrainCells({ x: 0, z: 0 }, { x: 2, z: 2 }, { maxCells: 1.5 }), []);
});


test("terrain corner blending shares matching heights across adjacent tiles", () => {
  const corners = computeTerrainCornerHeights([
    { x: 0, z: 0, y: 1 },
    { x: 1, z: 0, y: 3 },
    { x: 0, z: 1, y: 1 },
    { x: 1, z: 1, y: 3 }
  ]);
  const first = corners.find(tile => tile.x === 0 && tile.z === 0);
  const right = corners.find(tile => tile.x === 1 && tile.z === 0);
  assert.equal(first.positiveXPositiveZ, 2.5);
  assert.equal(right.negativeXPositiveZ, 2.5);
  assert.equal(first.negativeXNegativeZ, 1.5);
});

test("terrain corner blending handles sparse edges and rejects malformed collections", () => {
  const corners = computeTerrainCornerHeights([
    { x: 4, z: -2, y: 2 },
    null,
    { x: Number.NaN, z: 0, y: 1 }
  ]);
  assert.equal(corners.length, 1);
  assert.equal(corners[0].negativeXNegativeZ, 2.5);
  assert.equal(corners[0].positiveXPositiveZ, 2.5);
  assert.deepEqual(computeTerrainCornerHeights(null), []);
});


test("terrain corner blending keeps stacked height layers separate", () => {
  const corners = computeTerrainCornerHeights([
    { x: 0, z: 0, y: 1 },
    { x: 0, z: 0, y: 3 },
    { x: 1, z: 0, y: 1.2 },
    { x: 1, z: 0, y: 3.2 }
  ]);
  const lower = corners.find(tile => tile.x === 0 && tile.z === 0 && tile.y === 1);
  const upper = corners.find(tile => tile.x === 0 && tile.z === 0 && tile.y === 3);
  assert.equal(lower.positiveXNegativeZ, 1.6);
  assert.equal(upper.positiveXNegativeZ, 3.6);
});

test("terrain sculpt raises and lowers with soft radial falloff", () => {
  const tiles = [{ x: 0, z: 0, y: 1 }, { x: 1, z: 0, y: 1 }, { x: 2, z: 0, y: 1 }];
  const raised = sculptTerrainHeights(tiles, { x: 0, z: 0 }, 2, "raise", 0.4);
  assert.equal(raised.length, 3);
  assert.ok(raised[0].y > raised[1].y);
  assert.ok(raised[1].y > raised[2].y);
  const lowered = sculptTerrainHeights(tiles, { x: 0, z: 0 }, 2, "lower", 0.4);
  assert.ok(lowered[0].y < 1);
  assert.ok(lowered[0].y >= 0.5);
});

test("terrain sculpt edits stacked layers independently", () => {
  const tiles = [
    { x: 0, z: 0, y: 1 },
    { x: 0, z: 0, y: 3 },
    { x: 1, z: 0, y: 1.2 },
    { x: 1, z: 0, y: 3.2 }
  ];
  const raised = sculptTerrainHeights(tiles, { x: 0, z: 0 }, 1, "raise", 0.4);
  const lowerLayer = raised.find(change => change.x === 0 && change.z === 0 && change.fromY === 1);
  const upperLayer = raised.find(change => change.x === 0 && change.z === 0 && change.fromY === 3);
  assert.ok(lowerLayer && lowerLayer.y > 1);
  assert.ok(upperLayer && upperLayer.y > 3);
  assert.notEqual(lowerLayer.y, upperLayer.y);
});

test("terrain sculpt smooths toward neighbouring heights and respects limits", () => {
  const tiles = [{ x: 0, z: 0, y: 3 }, { x: 1, z: 0, y: 1 }, { x: 0, z: 1, y: 1 }];
  const smoothed = sculptTerrainHeights(tiles, { x: 0, z: 0 }, 1, "smooth", 0.5);
  const center = smoothed.find(tile => tile.x === 0 && tile.z === 0);
  assert.ok(center.y < 3);
  const bounded = sculptTerrainHeights([{ x: 0, z: 0, y: 4.4 }], { x: 0, z: 0 }, 1, "raise", 2);
  assert.equal(bounded[0].y, 4.5);
});

test("terrain sculpt rejects invalid modes, radius and tile data", () => {
  assert.deepEqual(sculptTerrainHeights([], { x: 0, z: 0 }, 1, "raise"), []);
  assert.deepEqual(sculptTerrainHeights([{ x: 0, z: 0, y: 1 }], { x: 0, z: 0 }, 0, "raise"), []);
  assert.deepEqual(sculptTerrainHeights([{ x: 0, z: 0, y: 1 }], { x: 0, z: 0 }, 1, "delete"), []);
  assert.deepEqual(sculptTerrainHeights(null, null), []);
});

test("world atmosphere validates presets, fog, and custom sun controls", () => {
  assert.deepEqual(normalizeAtmosphere({ preset: "night", fog: false, sunIntensity: 1.6, sunAzimuth: 90, sunElevation: 35 }), {
    preset: "night", fog: false, sunIntensity: 1.6, sunAzimuth: 90, sunElevation: 35
  });
  assert.deepEqual(normalizeAtmosphere({ preset: "unknown", fog: "off", sunIntensity: 9, sunAzimuth: -20, sunElevation: 120 }), {
    preset: "day", fog: true, sunIntensity: 4, sunAzimuth: 0, sunElevation: 85
  });
  assert.deepEqual(normalizeAtmosphere(null), {
    preset: "day", fog: true, sunIntensity: 3, sunAzimuth: 315, sunElevation: 55
  });
  assert.deepEqual(ATMOSPHERE_PRESETS, ["day", "sunset", "night", "mist"]);
});


test("Creator Studio operation gates prevent overlapping cloud and publish mutations", () => {
  const gate = createOperationGate();
  assert.equal(gate.isActive, false);
  assert.equal(gate.acquire(), true);
  assert.equal(gate.isActive, true);
  assert.equal(gate.acquire(), false);
  gate.release();
  assert.equal(gate.isActive, false);
  assert.equal(gate.acquire(), true);
  gate.release();
});


test("creator world filtering returns only the signed-in creator's worlds", () => {
  const worlds = [
    { id: "one", ownerName: "Builder", name: "Forest" },
    { id: "two", ownerName: "Other", name: "Desert" },
    { id: "three", ownerName: "builder", name: "Castle" },
    { id: "four", ownerName: "", name: "Unowned" },
    null
  ];
  assert.deepEqual(filterCreatorWorlds(worlds, " BUILDER ").map(world => world.id), ["one", "three"]);
  assert.deepEqual(filterCreatorWorlds(worlds, null), []);
  assert.deepEqual(filterCreatorWorlds(null, "Builder"), []);
});


test("creator world summary counts only owned worlds and uses real catalog fields", () => {
  const worlds = [
    { id: "a", ownerName: "Builder", objectCount: 12, genre: "Obby", updatedAt: "2026-12-28T10:00:00.000Z" },
    { id: "b", ownerName: "builder", objectCount: 8, genre: "Racing", updatedAt: "2026-12-29T10:00:00.000Z" },
    { id: "c", ownerName: "Other", objectCount: 500, genre: "Adventure", updatedAt: "2026-12-30T10:00:00.000Z" },
    { id: "d", ownerName: "Builder", objectCount: -2, genre: "", updatedAt: "invalid-date" }
  ];
  assert.deepEqual(summarizeCreatorWorlds(worlds, "Builder"), {
    worldCount: 3,
    objectCount: 20,
    genreCounts: { Obby: 1, Racing: 1, Other: 1 },
    latestUpdatedAt: "2026-12-29T10:00:00.000Z"
  });
  assert.deepEqual(summarizeCreatorWorlds(worlds, null), {
    worldCount: 0, objectCount: 0, genreCounts: {}, latestUpdatedAt: null
  });
});


test("creator world summaries safely count prototype-like genre labels", () => {
  const summary = summarizeCreatorWorlds([
    { id: "a", ownerName: "Builder", genre: "__proto__", objectCount: 1 },
    { id: "b", ownerName: "Builder", genre: "constructor", objectCount: 1 },
    { id: "c", ownerName: "Builder", genre: "toString", objectCount: 1 },
    { id: "d", ownerName: "Builder", genre: "__proto__", objectCount: 1 }
  ], "Builder");
  assert.equal(summary.worldCount, 4);
  assert.equal(summary.genreCounts["__proto__"], 2);
  assert.equal(summary.genreCounts.constructor, 1);
  assert.equal(summary.genreCounts.toString, 1);
  assert.equal(Object.getPrototypeOf(summary.genreCounts), Object.prototype);
});

test("removing a creator world only removes the matching world owned by that creator", () => {
  const worlds = [
    { id: "one", ownerName: "Builder" },
    { id: "two", ownerName: "Other" },
    { id: "three", ownerName: "builder" }
  ];
  assert.deepEqual(removeCreatorWorld(worlds, "one", " builder "), [
    { id: "two", ownerName: "Other" },
    { id: "three", ownerName: "builder" }
  ]);
  assert.deepEqual(removeCreatorWorld(worlds, "two", "Builder"), worlds);
  assert.deepEqual(removeCreatorWorld(worlds, "", "Builder"), worlds);
  assert.deepEqual(removeCreatorWorld(null, "one", "Builder"), []);
});

test("Creator Studio cloud draft responses require valid identities and bounded metadata", () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const project = {
    id, revision: 2, name: "Cloud World", description: "Saved draft", genre: "Adventure",
    atmosphere: { preset: "day", fog: false, sunIntensity: 1, sunAzimuth: 0, sunElevation: 45 },
    objects: [{ type: "spawn", x: 0, y: 1, z: 0, scale: 1, rotationY: 0, color: "#67dfff" }]
  };
  assert.deepEqual(validateCreatorCloudDraft(project), project);
  assert.equal(validateCreatorCloudDraft({ ...project, revision: 0 }), null);
  assert.equal(validateCreatorCloudDraft({ ...project, id: "not-a-uuid" }), null);
  assert.equal(validateCreatorCloudDraft({ ...project, objects: [{ ...project.objects[0], x: 41 }] }), null);

  const list = [{ id, name: "Cloud World", objectCount: 1, revision: 2, updatedAt: "2026-12-30T10:00:00.000Z" }];
  assert.deepEqual(validateCreatorDraftList(list), list);
  assert.equal(validateCreatorDraftList({ projects: list }), null);
  assert.equal(validateCreatorDraftList([{ ...list[0], objectCount: 121 }]), null);
  assert.equal(validateCreatorDraftList([{ ...list[0], id: "bad-id" }]), null);
  assert.equal(validateCreatorDraftList([list[0], list[0]]), null);
});

test("Creator Studio exports validated portable projects within the import size limit", () => {
  const project = {
    name: "Empty World",
    description: "",
    genre: "Adventure",
    atmosphere: { preset: "day", fog: false, sunIntensity: 1, sunAzimuth: 0, sunElevation: 45 },
    objects: []
  };
  const serialized = serializeCreatorProject(project);
  assert.equal(typeof serialized, "string");
  const parsed = JSON.parse(serialized);
  assert.deepEqual(validateCreatorImport(parsed), project);
  assert.equal(serializeCreatorProject({ ...project, objects: [{ type: "box", x: 999, y: 0, z: 0, scale: 1, color: "#ffffff" }] }), null);
  assert.equal(serializeCreatorProject({ ...project, description: "x".repeat(181) }), null);
  assert.equal(serializeCreatorProject({ ...project, objects: [{ type: "box", x: 0, y: 0, z: 0, scale: 1, color: "#ffffff", name: "x".repeat(29) }] }), null);
  assert.equal(serializeCreatorProject({ ...project, extra: "x".repeat(210000) }), null);
});

test("Creator Studio import accepts valid portable projects and rejects malformed payloads", () => {
  const project = {
    name: "Crystal Run",
    description: "A small world",
    genre: "Adventure",
    objects: [
      { type: "spawn", x: 0, y: 1, z: 0, scale: 1, rotationY: 0, color: "#67dfff" },
      { type: "goal", x: 8, y: 1, z: 0, scale: 1, rotationY: 90, color: "#6ee7a8" }
    ]
  };
  assert.deepEqual(validateCreatorImport({ format: "quanta-creator-project", version: 1, project }), project);
  for (const payload of [
    null,
    [],
    { format: "other", version: 1, project },
    { format: "quanta-creator-project", version: 2, project },
    { format: "quanta-creator-project", version: 1, project: [] },
    { format: "quanta-creator-project", version: 1, project: { ...project, name: "x".repeat(37) } },
    { format: "quanta-creator-project", version: 1, project: { ...project, objects: Array(121).fill(project.objects[0]) } },
    { format: "quanta-creator-project", version: 1, project: { ...project, objects: [{ ...project.objects[0], x: 40.01 }] } },
    { format: "quanta-creator-project", version: 1, project: { ...project, objects: [{ ...project.objects[0], color: "red" }] } },
    { format: "quanta-creator-project", version: 1, project: { ...project, objects: [Object.assign([], project.objects[0])] } }
  ]) assert.equal(validateCreatorImport(payload), null);
});

test("pre-publish validation requires a name, supported genre, spawn and goal", () => {
  const valid = { name:"Crystal Run", description:"A short obby", genre:"Obby", objects:[
    {id:"spawn-1",type:"spawn",x:0,y:1,z:0,scale:1,rotationY:0,color:"#67dfff"},
    {id:"goal-1",type:"goal",x:8,y:1,z:0,scale:1,rotationY:0,color:"#6ee7a8"}
  ]};
  assert.deepEqual(validateWorldForPublishing(valid),{valid:true,errors:[],warnings:["No checkpoints found. Longer worlds may be harder to replay."]});
  const missing=validateWorldForPublishing({...valid,name:" ",objects:[{...valid.objects[0],type:"box"}]});
  assert.equal(missing.valid,false);
  assert.ok(missing.errors.some(error=>error.includes("world name")));
  assert.ok(missing.errors.some(error=>error.includes("spawn point")));
  assert.ok(missing.errors.some(error=>error.includes("goal")));
});
test("pre-publish validation rejects duplicate IDs, invalid transforms and oversized scenes", () => {
  const objects=[{id:"same",type:"spawn",x:0,y:1,z:0,scale:1,rotationY:0},{id:"same",type:"goal",x:NaN,y:1,z:0,scale:1,rotationY:0}];
  const result=validateWorldForPublishing({name:"Test",description:"",genre:"Adventure",objects});
  assert.equal(result.valid,false);
  assert.ok(result.errors.some(error=>error.includes("duplicate ID")));
  assert.ok(result.errors.some(error=>error.includes("invalid or out-of-bounds transform")));
  assert.ok(result.errors.some(error=>error.includes("invalid colour")));
  assert.equal(validateWorldForPublishing(null).valid,false);
  const validObject = {id:"safe",type:"box",x:0,y:1,z:0,scale:1,rotationY:0,color:"#ffffff"};
  for (const invalid of [
    {...validObject,x:40.01},
    {...validObject,y:-0.01},
    {...validObject,z:-40.01},
    {...validObject,scale:8.01},
    {...validObject,rotationY:361},
    {...validObject,color:"red"},
    {...validObject,color:"#fff"}
  ]) {
    const checked=validateWorldForPublishing({name:"Bounds",description:"",genre:"Other",objects:[
      {...validObject,id:"spawn",type:"spawn"},
      {...validObject,id:"goal",type:"goal"},
      {...invalid,id:"bad"}
    ]});
    assert.equal(checked.valid,false);
  }
  const arrayObject = validateWorldForPublishing({name:"Array",description:"",genre:"Other",objects:[
    {...validObject,id:"spawn",type:"spawn"},
    {...validObject,id:"goal",type:"goal"},
    Object.assign([], {id:"array",type:"box",x:0,y:1,z:0,scale:1,rotationY:0,color:"#ffffff"})
  ]});
  assert.ok(arrayObject.errors.some(error=>error.includes("unsupported object type")));
  const tooMany=Array.from({length:121},(_,i)=>({id:"item-"+i,type:"box",x:0,y:1,z:0,scale:1,rotationY:0}));
  assert.ok(validateWorldForPublishing({name:"Big",description:"",genre:"Other",objects:tooMany}).errors.some(error=>error.includes("120")));
});

test("playtest evidence blocks publishing without a completed run", () => {
  assert.deepEqual(validatePlaytestEvidence(null, 2), {
    valid:false,
    errors:["Complete at least one playtest before publishing."],
    warnings:[],
    completions:0,
    bestStars:0
  });
  const result=validatePlaytestEvidence({completions:2,bestStars:1},3);
  assert.equal(result.valid,true);
  assert.deepEqual(result.warnings,["Your best playtest collected 1 of 3 stars."]);
});


test("world performance analysis estimates scene complexity without claiming device FPS", () => {
  const report = analyzeWorldPerformance([
    { type: "box", color: "#ffffff" },
    { type: "sphere", color: "#ffffff" },
    { type: "terrain", color: "#4d9854" },
    { type: "terrain", color: "#c6a46a" }
  ]);
  assert.equal(report.objectCount, 4);
  assert.equal(report.terrainTiles, 2);
  assert.equal(report.estimatedTriangles, 708);
  assert.equal(report.colorCount, 3);
  assert.equal(report.level, "low");
  assert.ok(report.recommendations.some(message => message.includes("modest")));
});

test("world performance analysis warns about large scenes and many materials", () => {
  const objects = Array.from({ length: 90 }, (_, index) => ({
    type: "sphere",
    color: "#" + (index + 0x100000).toString(16).slice(-6)
  }));
  const report = analyzeWorldPerformance(objects);
  assert.equal(report.objectCount, 90);
  assert.equal(report.level, "high");
  assert.ok(report.recommendations.some(message => message.includes("Large scene")));
  assert.ok(report.recommendations.some(message => message.includes("colours")));
});

test("world performance analysis safely handles malformed input", () => {
  assert.equal(analyzeWorldPerformance(null).level, "unknown");
  const report = analyzeWorldPerformance([null, {}, { type: "mystery", color: "red" }]);
  assert.equal(report.objectCount, 2);
  assert.equal(report.estimatedTriangles, 48);
  assert.equal(report.colorCount, 0);
});

test("world performance recommendations use their own metrics and thresholds", () => {
  const manyObjects = analyzeWorldPerformance(Array.from({ length: 45 }, () => ({ type: "box" })));
  assert.ok(manyObjects.recommendations.some(message => message.includes("Many scene objects")));
  assert.equal(manyObjects.recommendations.some(message => message.includes("Large terrain")), false);

  const manyTerrainTiles = analyzeWorldPerformance(Array.from({ length: 60 }, () => ({ type: "terrain" })));
  assert.ok(manyTerrainTiles.recommendations.some(message => message.includes("Large terrain")));
  assert.equal(manyTerrainTiles.recommendations.some(message => message.includes("colours/materials")), false);

  const manyMaterials = analyzeWorldPerformance(Array.from({ length: 32 }, (_, index) => ({
    type: "box",
    color: "#" + (index + 0x100000).toString(16).slice(-6)
  })));
  assert.ok(manyMaterials.recommendations.some(message => message.includes("colours/materials")));
});


test("render profile scales down antialiasing, shadows and pixel ratio on low-end devices", () => {
  const profile = getDeviceRenderProfile({ deviceMemory: 4, hardwareConcurrency: 4, pixelRatio: 3 });
  assert.deepEqual(profile, { tier: "low", pixelRatio: 1, antialias: false, shadows: false, shadowMapSize: 512 });
});

test("render profile balances standard devices and caps high-density displays", () => {
  const standard = getDeviceRenderProfile({ deviceMemory: 6, hardwareConcurrency: 6, pixelRatio: 2 });
  assert.equal(standard.tier, "standard");
  assert.equal(standard.pixelRatio, 1.5);
  assert.equal(standard.shadows, true);
  const high = getDeviceRenderProfile({ deviceMemory: 8, hardwareConcurrency: 8, pixelRatio: 3 });
  assert.equal(high.tier, "high");
  assert.equal(high.pixelRatio, 1.75);
  assert.equal(high.shadowMapSize, 2048);
});

test("render profile uses safe defaults when device hints are unavailable", () => {
  const profile = getDeviceRenderProfile({});
  assert.equal(profile.tier, "standard");
  assert.equal(profile.pixelRatio, 1);
  assert.equal(profile.antialias, true);
});


test("mobile joystick maps thumb movement to directional inputs", () => {
  assert.deepEqual(getJoystickDirections(0, -40, 50), { up: true, down: false, left: false, right: false });
  assert.deepEqual(getJoystickDirections(40, 0, 50), { up: false, down: false, left: false, right: true });
  assert.deepEqual(getJoystickDirections(-40, 40, 50), { up: false, down: true, left: true, right: false });
  assert.deepEqual(getJoystickDirections(4, 4, 50), { up: false, down: false, left: false, right: false });
  assert.deepEqual(getJoystickDirections(40, 0, 0), { up: false, down: false, left: false, right: true });
});


test("camera drag deltas respect sensitivity and ignore invalid coordinates", () => {
  assert.deepEqual(getCameraDragDelta(10, 20, 2), { yaw: 0.08, pitch: 0.12 });
  assert.deepEqual(getCameraDragDelta(-5, 10, 0), { yaw: -0, pitch: 0 });
  assert.deepEqual(getCameraDragDelta(Number.NaN, Number.POSITIVE_INFINITY), { yaw: 0, pitch: 0 });
});

import { getFollowCameraBlend } from "../src/camera-follow.js";

test("camera follow blend is smooth, frame-rate aware, and bounded", () => {
  assert.equal(getFollowCameraBlend(0), 0);
  assert.equal(getFollowCameraBlend(-1), 0);
  assert.equal(getFollowCameraBlend(Number.NaN), 0);
  assert.equal(getFollowCameraBlend(1 / 60), getFollowCameraBlend(1 / 60));
  assert.ok(getFollowCameraBlend(1 / 30) > getFollowCameraBlend(1 / 60));
  assert.ok(getFollowCameraBlend(0.25) < 1);
  assert.equal(getFollowCameraBlend(2), getFollowCameraBlend(0.25));
  assert.equal(getFollowCameraBlend(0.1, 0), 0);
  assert.equal(getFollowCameraBlend(0.1, Number.POSITIVE_INFINITY), 0);
  assert.ok(getFollowCameraBlend(0.1, 100) < 1);
});

import { getAvatarMotionPose, getAvatarLandingPose, getAvatarMotionStyle, getAvatarIdlePose, getAvatarAirPose, getAvatarAccessoryMotionPose } from "../src/avatar-motion.js";

test("avatar motion blends walking, sprinting, idle, and invalid inputs safely", () => {
  const walk = getAvatarMotionPose(Math.PI / 2, 0, 1);
  const sprint = getAvatarMotionPose(Math.PI / 2, 1, 1);
  const idle = getAvatarMotionPose(Math.PI / 2, 0, 0);
  assert.ok(walk.armSwing > 0);
  assert.ok(sprint.armSwing > walk.armSwing);
  assert.ok(sprint.legSwing > walk.legSwing);
  assert.equal(idle.armSwing, 0);
  assert.equal(idle.legSwing, 0);
  assert.equal(idle.idleArm, Math.sin((Math.PI / 2) * 0.55) * 0.035);
  assert.equal(getAvatarMotionPose(Number.NaN).armSwing, 0);
  assert.equal(getAvatarMotionPose(1, Number.NaN, Number.NaN).legSwing, 0);
  assert.equal(getAvatarMotionPose(1, 1, 1, true).armSwing, Math.sin(1) * 0.67 * 0.35);
});


test("avatar landing pose creates a bounded symmetric squash and recovers at rest", () => {
  assert.deepEqual(getAvatarLandingPose(0), { scaleX: 1, scaleY: 1, scaleZ: 1 });
  const impact = getAvatarLandingPose(1);
  assert.equal(impact.scaleX, 1.12);
  assert.equal(impact.scaleY, 0.78);
  assert.equal(impact.scaleZ, impact.scaleX);
  assert.deepEqual(getAvatarLandingPose(5), impact);
  assert.deepEqual(getAvatarLandingPose(-1), getAvatarLandingPose(0));
  assert.deepEqual(getAvatarLandingPose(Number.NaN), getAvatarLandingPose(0));
});


test("avatar motion styles provide distinct bounded locomotion profiles with a safe fallback", () => {
  const explorer = getAvatarMotionStyle("🧑‍🚀");
  const dragon = getAvatarMotionStyle("🐉");
  const octopus = getAvatarMotionStyle("🐙");
  assert.notEqual(dragon.strideRate, explorer.strideRate);
  assert.notEqual(octopus.swingScale, explorer.swingScale);
  for (const avatar of ["🧑‍🚀", "🦊", "🐉", "🤖", "🐼", "🦄", "🐺", "🐸", "🐱", "🦈", "🐙", "🦖", "unknown"]) {
    const style = getAvatarMotionStyle(avatar);
    assert.ok(style.strideRate >= 0.7 && style.strideRate <= 1.3);
    assert.ok(style.swingScale >= 0.7 && style.swingScale <= 1.3);
  }
  assert.deepEqual(getAvatarMotionStyle("unknown"), explorer);
});


test("avatar idle sway varies by avatar while staying subtle and finite", () => {
  const explorer = getAvatarIdlePose(2, "🧑‍🚀");
  const robot = getAvatarIdlePose(2, "🤖");
  const frog = getAvatarIdlePose(2, "🐸");
  assert.ok(Number.isFinite(explorer));
  assert.notEqual(robot, frog);
  assert.ok(Math.abs(explorer) <= 0.035);
  assert.ok(Math.abs(robot) <= 0.035 * 1.3);
  assert.equal(getAvatarIdlePose(Number.NaN, "🧑‍🚀"), 0);
  assert.equal(getAvatarIdlePose(2, "unknown"), explorer);
});


test("avatar airborne poses vary by avatar and transition between rising and falling", () => {
  const robot = getAvatarAirPose("🤖", 12);
  const frog = getAvatarAirPose("🐸", 12);
  const falling = getAvatarAirPose("🐸", -12);
  assert.notEqual(robot.armPitch, frog.armPitch);
  assert.notEqual(frog.legPitch, falling.legPitch);
  for (const pose of [robot, frog, falling, getAvatarAirPose("unknown", Number.NaN)]) {
    assert.ok(Number.isFinite(pose.armPitch));
    assert.ok(Number.isFinite(pose.legPitch));
    assert.ok(Math.abs(pose.armPitch) <= 1);
    assert.ok(Math.abs(pose.legPitch) <= 1);
  }
});


test("avatar accessory motion is distinct, subtle, and safe for invalid phases", () => {
  const cat = getAvatarAccessoryMotionPose(2, "🐱");
  const octopus = getAvatarAccessoryMotionPose(2, "🐙");
  assert.notEqual(cat.tailYaw, octopus.tailYaw);
  assert.ok(Math.abs(cat.tailYaw) <= 0.2);
  assert.ok(Math.abs(octopus.tentacleSway) <= 0.2);
  assert.deepEqual(getAvatarAccessoryMotionPose(Number.NaN, "🐱"), { tailYaw: 0, tentacleSway: 0 });
  assert.ok(Number.isFinite(getAvatarAccessoryMotionPose(100000, "🦖").tailYaw));
});


import { getCameraOcclusionDistance } from "../src/camera-occlusion.js";
import { getRemoteInterpolationAlpha } from "../src/remote-interpolation.js";
import { normalizeRemotePosition } from "../src/remote-position.js";

test("camera occlusion retracts immediately and recovers smoothly", () => {
  assert.equal(getCameraOcclusionDistance(9, 4, 1 / 60), 4);
  const recovering = getCameraOcclusionDistance(4, 9, 1 / 60);
  assert.ok(recovering > 4 && recovering < 9);
  assert.equal(getCameraOcclusionDistance(4, 9, 0), 4);
  assert.equal(getCameraOcclusionDistance(9, 4, 0.1), 4);
  assert.ok(getCameraOcclusionDistance(4, 9, 1) < 9);
  assert.equal(getCameraOcclusionDistance(Number.NaN, Number.NaN, Number.NaN), 1.35);
  assert.equal(getCameraOcclusionDistance(4, 9, 0.1, Number.NaN), getCameraOcclusionDistance(4, 9, 0.1, 3.5));
});


test("remote player interpolation is frame-rate aware and safely bounded", () => {
  assert.equal(getRemoteInterpolationAlpha(0), 0);
  assert.equal(getRemoteInterpolationAlpha(-1), 0);
  assert.equal(getRemoteInterpolationAlpha(Number.NaN), 0);
  assert.ok(getRemoteInterpolationAlpha(1 / 30) > getRemoteInterpolationAlpha(1 / 60));
  assert.ok(getRemoteInterpolationAlpha(1 / 60) > 0);
  assert.ok(getRemoteInterpolationAlpha(0.1) < 1);
  assert.equal(getRemoteInterpolationAlpha(2), getRemoteInterpolationAlpha(0.1));
  assert.equal(getRemoteInterpolationAlpha(0.1, 0), 0);
  assert.equal(getRemoteInterpolationAlpha(0.1, Number.NaN), getRemoteInterpolationAlpha(0.1));
});

test("remote movement packets require finite, server-bounded coordinates and yaw", () => {
  assert.deepEqual(normalizeRemotePosition({ x: 1, y: -2, z: 3, yaw: Math.PI }), { x: 1, y: -2, z: 3, yaw: Math.PI });
  assert.deepEqual(normalizeRemotePosition({ x: 200, y: -200, z: 0, yaw: Math.PI * 4 }), { x: 200, y: -200, z: 0, yaw: Math.PI * 4 });
  assert.equal(normalizeRemotePosition({ x: 201, y: 0, z: 0, yaw: 0 }), null);
  assert.equal(normalizeRemotePosition({ x: 0, y: -201, z: 0, yaw: 0 }), null);
  assert.equal(normalizeRemotePosition({ x: 0, y: 0, z: Infinity, yaw: 0 }), null);
  assert.equal(normalizeRemotePosition({ x: 0, y: 0, z: 0, yaw: Math.PI * 5 }), null);
  assert.equal(normalizeRemotePosition(null), null);
  assert.equal(normalizeRemotePosition([]), null);
});


import { getReconnectDelay } from "../src/connection-retry.js";

test("multiplayer reconnect delays use bounded jitter and reject invalid attempts", () => {
  const midpoint = () => 0.5;
  assert.equal(getReconnectDelay(1, midpoint), 1000);
  assert.equal(getReconnectDelay(2, midpoint), 2000);
  assert.equal(getReconnectDelay(3, midpoint), 4000);
  assert.equal(getReconnectDelay(4, midpoint), 8000);
  assert.equal(getReconnectDelay(5, midpoint), 16000);
  assert.equal(getReconnectDelay(1, () => 0), 800);
  assert.equal(getReconnectDelay(1, () => 1), 1200);
  assert.equal(getReconnectDelay(5, () => 0), 12800);
  assert.equal(getReconnectDelay(5, () => 1), 19200);
  assert.equal(getReconnectDelay(2, () => Number.NaN), 2000);
  assert.equal(getReconnectDelay(2, null), 2000);
  assert.equal(getReconnectDelay(2, () => { throw new Error("random unavailable"); }), 2000);
  assert.equal(getReconnectDelay(6), null);
  assert.equal(getReconnectDelay(0), null);
  assert.equal(getReconnectDelay(Number.NaN), null);
});

test("multiplayer reconnect jitter clamps injected random samples and skips invalid attempts", () => {
  let calls = 0;
  const random = (value) => () => { calls += 1; return value; };
  assert.equal(getReconnectDelay(1, random(-10)), 800);
  assert.equal(getReconnectDelay(1, random(10)), 1200);
  const callsBeforeInvalidAttempt = calls;
  assert.equal(getReconnectDelay(0, random(0.25)), null);
  assert.equal(calls, callsBeforeInvalidAttempt);
});

import { createJoinSyncMessage } from "../src/join-sync.js";

test("multiplayer join immediately synchronizes the active player state", () => {
  assert.deepEqual(createJoinSyncMessage({ active: true, world: 0, player: { position: { x: 4, y: 2, z: -7 } }, yaw: Math.PI * 3 }), { type: "move", position: { x: 4, y: 2, z: -7, yaw: Math.PI } });
  const raceState = { position: { x: 1, y: 2, z: 3, yaw: 0 }, progress: 0.4, lane: 1, speed: 20, laps: 2 };
  assert.deepEqual(createJoinSyncMessage({ active: true, world: 2, raceState }), { type: "race", ...raceState });
  assert.equal(createJoinSyncMessage({ active: false, world: 0, player: { position: { x: 0, y: 0, z: 0 } }, yaw: 0 }), null);
  assert.equal(createJoinSyncMessage({ active: true, world: 0, player: { position: { x: Infinity, y: 0, z: 0 } }, yaw: 0 }), null);
  assert.equal(createJoinSyncMessage({ active: true, world: 2, raceState: null }), null);
});

import { getMultiplayerErrorStatus, isTerminalMultiplayerError } from "../src/multiplayer-status.js";

test("multiplayer status explains known errors and safely handles unknown server codes", () => {
  const fallback = "ROOM ERROR · Something went wrong. Try reconnecting.";
  assert.equal(getMultiplayerErrorStatus("session_expired"), "SESSION EXPIRED · Sign in again to rejoin private rooms.");
  assert.equal(getMultiplayerErrorStatus("session_signed_out"), "SIGNED OUT · Your multiplayer session has ended. Sign in again to rejoin private rooms.");
  assert.equal(getMultiplayerErrorStatus("private_room_invite_required"), "PRIVATE ROOM · Accept the invitation in Avatar Studio first.");
  assert.equal(getMultiplayerErrorStatus("quick_chat_cooldown"), "QUICK CHAT · Wait a moment before sending another phrase.");
  assert.equal(getMultiplayerErrorStatus("movement_rejected"), fallback);
  assert.equal(getMultiplayerErrorStatus("toString"), fallback);
  assert.equal(getMultiplayerErrorStatus("__proto__"), fallback);
  assert.equal(getMultiplayerErrorStatus("<img src=x onerror=alert(1)>"), fallback);
  assert.equal(getMultiplayerErrorStatus("x".repeat(10000)), fallback);
  assert.equal(getMultiplayerErrorStatus(null), fallback);
  assert.equal(isTerminalMultiplayerError("session_expired"), true);
  assert.equal(isTerminalMultiplayerError("session_signed_out"), true);
  assert.equal(isTerminalMultiplayerError("private_room_invite_required"), false);
  assert.equal(isTerminalMultiplayerError("movement_rejected"), false);
});

import { normalizeMultiplayerAddress } from "../src/multiplayer-address.js";

test("multiplayer addresses accept only clean ws and wss endpoints", () => {
  assert.equal(normalizeMultiplayerAddress("ws://localhost:8787/multiplayer"), "ws://localhost:8787/multiplayer");
  assert.equal(normalizeMultiplayerAddress("  wss://games.example.com/room  "), "wss://games.example.com/room");
  for (const address of [
    "", null, 42, "http://localhost:8787", "javascript:alert(1)",
    "ws://", "ws://user:pass@example.com/socket",
    "wss://example.com/socket#fragment", "x".repeat(2049)
  ]) assert.equal(normalizeMultiplayerAddress(address), null);
});

import { sendMultiplayerMessage } from "../src/multiplayer-send.js";

test("multiplayer sends fail safely for closed sockets and serialization or transport errors", () => {
  const sent = [];
  const socket = { readyState: 1, send: (payload) => sent.push(JSON.parse(payload)) };
  assert.equal(sendMultiplayerMessage(socket, { type: "move", x: 2 }), true);
  assert.deepEqual(sent, [{ type: "move", x: 2 }]);
  assert.equal(sendMultiplayerMessage({ ...socket, readyState: 0 }, { type: "move" }), false);
  assert.equal(sendMultiplayerMessage({ readyState: 1 }, { type: "move" }), false);
  assert.equal(sendMultiplayerMessage({ readyState: 1, send() { throw new Error("socket closed"); } }, { type: "move" }), false);
  const circular = {}; circular.self = circular;
  assert.equal(sendMultiplayerMessage(socket, circular), false);
});
