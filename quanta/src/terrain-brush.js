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
