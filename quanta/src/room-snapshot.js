const OBJECTIVE_KEY_PATTERN = /^[a-z0-9][a-z0-9:_-]{2,63}$/;
const BUILD_BLOCK_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_BUILD_BLOCKS = 48;
const MAX_OBJECTIVES = 128;

export function normalizeObjectiveSnapshot(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const key of value) {
    if (typeof key !== "string" || !OBJECTIVE_KEY_PATTERN.test(key) || seen.has(key)) continue;
    seen.add(key);
    result.push(key);
    if (result.length >= MAX_OBJECTIVES) break;
  }
  return result;
}

export function normalizeBuildSnapshot(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const block of value) {
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    const { id, x, y, z, shape, colour } = block;
    if (typeof id !== "string" || !BUILD_BLOCK_ID_PATTERN.test(id) || seen.has(id)) continue;
    if (![x, y, z].every(Number.isFinite) || Math.abs(x) > 37 || Math.abs(z) > 37 || y < 0.45 || y > 35) continue;
    if (!Number.isInteger(shape) || shape < 0 || shape > 2 || !Number.isInteger(colour) || colour < 0 || colour > 4) continue;
    seen.add(id);
    result.push({ id, x, y, z, shape, colour });
    if (result.length >= MAX_BUILD_BLOCKS) break;
  }
  return result;
}
