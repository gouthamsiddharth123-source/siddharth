const DEFAULT_MIN = -40;
const DEFAULT_MAX = 40;
const DEFAULT_MAX_CELLS = 200;

/**
 * Trace a grid-aligned line between two terrain brush samples.
 * Coordinates are clamped to the editable world; every returned cell is
 * integer-aligned and appears at most once.
 */
export function traceTerrainCells(from, to, {
  min = DEFAULT_MIN,
  max = DEFAULT_MAX,
  maxCells = DEFAULT_MAX_CELLS
} = {}) {
  if (!from || !to || ![from.x, from.z, to.x, to.z, min, max, maxCells].every(Number.isFinite)) return [];
  if (min > max || maxCells < 1) return [];

  const clamp = value => Math.max(min, Math.min(max, Math.round(value)));
  let x = clamp(from.x);
  let z = clamp(from.z);
  const endX = clamp(to.x);
  const endZ = clamp(to.z);
  const dx = Math.abs(endX - x);
  const dz = Math.abs(endZ - z);
  const stepX = x < endX ? 1 : -1;
  const stepZ = z < endZ ? 1 : -1;
  let error = dx - dz;
  const cells = [];

  while (cells.length < Math.min(maxCells, 2000)) {
    cells.push({ x, z });
    if (x === endX && z === endZ) break;
    const twiceError = error * 2;
    if (twiceError > -dz) {
      error -= dz;
      x += stepX;
    }
    if (twiceError < dx) {
      error += dx;
      z += stepZ;
    }
  }

  return cells;
}


/**
 * Expand a traced brush path into a bounded square stamp, keeping each
 * terrain cell unique and respecting the editable world limits.
 */
export function expandTerrainBrushCells(path, radius = 0, {
  min = DEFAULT_MIN,
  max = DEFAULT_MAX,
  maxCells = DEFAULT_MAX_CELLS
} = {}) {
  if (!Array.isArray(path) || ![radius, min, max, maxCells].every(Number.isFinite)) return [];
  if (!Number.isInteger(radius) || radius < 0 || radius > 6 || min > max || maxCells < 1) return [];
  const cells = [];
  const seen = new Set();
  const limit = Math.min(Math.floor(maxCells), 2000);
  for (const point of path) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z)) continue;
    const centerX = Math.max(min, Math.min(max, Math.round(point.x)));
    const centerZ = Math.max(min, Math.min(max, Math.round(point.z)));
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const x = centerX + dx;
        const z = centerZ + dz;
        if (x < min || x > max || z < min || z > max) continue;
        const key = x + "," + z;
        if (seen.has(key)) continue;
        seen.add(key);
        cells.push({ x, z });
        if (cells.length >= limit) return cells;
      }
    }
  }
  return cells;
}
