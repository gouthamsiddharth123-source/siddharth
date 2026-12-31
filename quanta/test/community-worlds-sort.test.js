import test from "node:test";
import assert from "node:assert/strict";
import { sortCommunityWorlds } from "../src/community-worlds-sort.js";

test("community catalog defaults to newest publication first without mutating the source", () => {
  const worlds = [
    { id: "older", name: "Older", publishedAt: "2026-12-01T10:00:00.000Z" },
    { id: "newer", name: "Newer", publishedAt: "2026-12-20T10:00:00.000Z" },
    { id: "unknown", name: "Unknown", publishedAt: "not-a-date" }
  ];
  const original = worlds.map((world) => world.id);
  assert.deepEqual(sortCommunityWorlds(worlds).map((world) => world.id), ["newer", "older", "unknown"]);
  assert.deepEqual(worlds.map((world) => world.id), original);
});

test("recently updated sorting falls back to publication time for older catalog entries", () => {
  const worlds = [
    { id: "published", name: "Published", publishedAt: "2026-12-20T00:00:00.000Z" },
    { id: "updated", name: "Updated", publishedAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-25T00:00:00.000Z" },
    { id: "invalid", name: "Invalid", publishedAt: "bad", updatedAt: "bad" }
  ];
  assert.deepEqual(sortCommunityWorlds(worlds, "updated").map((world) => world.id), ["updated", "published", "invalid"]);
});

test("name sorting is case-insensitive and handles numeric names naturally", () => {
  const worlds = [
    { id: "ten", name: "World 10" },
    { id: "two", name: "world 2" },
    { id: "alpha", name: "Alpha" }
  ];
  assert.deepEqual(sortCommunityWorlds(worlds, "name").map((world) => world.id), ["alpha", "two", "ten"]);
});

test("most-object sorting is descending and treats malformed counts as zero", () => {
  const worlds = [
    { id: "none", name: "None" },
    { id: "many", name: "Many", objectCount: 120 },
    { id: "invalid", name: "Invalid", objectCount: -1 },
    { id: "few", name: "Few", objectCount: 4 }
  ];
  assert.deepEqual(sortCommunityWorlds(worlds, "objects").map((world) => world.id), ["many", "few", "invalid", "none"]);
});

test("sorting uses deterministic name and ID tie-breakers", () => {
  const worlds = [
    { id: "z", name: "Same", publishedAt: "2026-12-20T00:00:00.000Z" },
    { id: "b", name: "Same", publishedAt: "2026-12-20T00:00:00.000Z" },
    { id: "a", name: "Other", publishedAt: "2026-12-20T00:00:00.000Z" }
  ];
  assert.deepEqual(sortCommunityWorlds(worlds).map((world) => world.id), ["a", "b", "z"]);
});

test("unknown sort modes safely fall back to newest and non-arrays return an empty list", () => {
  const worlds = [
    { id: "old", name: "Old", publishedAt: "2026-12-01T00:00:00.000Z" },
    { id: "new", name: "New", publishedAt: "2026-12-20T00:00:00.000Z" }
  ];
  assert.deepEqual(sortCommunityWorlds(worlds, "untrusted").map((world) => world.id), ["new", "old"]);
  assert.deepEqual(sortCommunityWorlds(null), []);
  assert.deepEqual(sortCommunityWorlds({ worlds }), []);
});
