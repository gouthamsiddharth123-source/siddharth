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
  if (!Number.isInteger(min) || !Number.isInteger(max) || min > max || !Number.isInteger(maxCells) || maxCells < 1) return [];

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
  if (!Number.isInteger(radius) || radius < 0 || radius > 6 || !Number.isInteger(min) || !Number.isInteger(max) || min > max || !Number.isInteger(maxCells) || maxCells < 1) return [];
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

/**
 * Resolve the four shared top-corner heights for each terrain tile.
 * Each corner averages the tile centers that meet at that grid corner,
 * producing matching heights on adjacent tiles without changing tile data.
 */
export function computeTerrainCornerHeights(tiles) {
  if (!Array.isArray(tiles)) return [];
  const lookup = new Map();
  const validTiles = tiles.filter(tile => tile && [tile.x, tile.z, tile.y].every(Number.isFinite));
  for (const tile of validTiles) {
    const key = Math.round(tile.x) + "," + Math.round(tile.z);
    if (!lookup.has(key)) lookup.set(key, []);
    lookup.get(key).push(tile);
  }
  const averageAt = (cells, referenceY) => {
    const heights = cells.map(([x, z]) => lookup.get(x + "," + z))
      .filter(Boolean)
      .map(stack => stack.reduce((nearest, tile) =>
        Math.abs(tile.y - referenceY) < Math.abs(nearest.y - referenceY) ? tile : nearest
      ).y + 0.5);
    return heights.length ? heights.reduce((sum, height) => sum + height, 0) / heights.length : null;
  };
  return validTiles.map(tile => {
    const x = Math.round(tile.x);
    const z = Math.round(tile.z);
    const centerHeight = tile.y + 0.5;
    const corner = (sx, sz) => averageAt([
      [x, z], [x + sx, z], [x, z + sz], [x + sx, z + sz]
    ], tile.y) ?? centerHeight;
    return {
      x: tile.x,
      z: tile.z,
      y: tile.y,
      negativeXNegativeZ: corner(-1, -1),
      positiveXNegativeZ: corner(1, -1),
      negativeXPositiveZ: corner(-1, 1),
      positiveXPositiveZ: corner(1, 1)
    };
  });
}

/**
 * Calculate bounded sculpt edits for existing terrain tiles.
 * Raise/lower use a soft radial falloff; smooth blends toward nearby heights.
 */
export function sculptTerrainHeights(tiles, center, radius = 1, mode = "raise", strength = 0.2, {
  minHeight = 0.5,
  maxHeight = 4.5
} = {}) {
  if (!Array.isArray(tiles) || !center || ![center.x, center.z, radius, strength, minHeight, maxHeight].every(Number.isFinite)) return [];
  if (!Number.isInteger(radius) || radius < 1 || radius > 6 || strength <= 0 || minHeight > maxHeight || !["raise", "lower", "smooth"].includes(mode)) return [];
  const lookup = new Map();
  for (const tile of tiles) {
    if (!tile || ![tile.x, tile.z, tile.y].every(Number.isFinite)) continue;
    const key = Math.round(tile.x) + "," + Math.round(tile.z);
    if (!lookup.has(key)) lookup.set(key, []);
    lookup.get(key).push(tile);
  }
  const cx = Math.round(center.x);
  const cz = Math.round(center.z);
  const changes = [];
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      const distance = Math.hypot(dx, dz);
      if (distance > radius) continue;
      const stack = lookup.get((cx + dx) + "," + (cz + dz));
      if (!stack) continue;
      const falloff = Math.max(0, 1 - distance / (radius + 0.5));
      for (const tile of stack) {
        let nextY = tile.y;
        if (mode === "raise") nextY += strength * falloff;
        else if (mode === "lower") nextY -= strength * falloff;
        else {
          let total = 0;
          let count = 0;
          for (let nx = -1; nx <= 1; nx++) for (let nz = -1; nz <= 1; nz++) {
            const neighbours = lookup.get((cx + dx + nx) + "," + (cz + dz + nz));
            if (neighbours) {
              const nearest = neighbours.reduce((best, candidate) =>
                Math.abs(candidate.y - tile.y) < Math.abs(best.y - tile.y) ? candidate : best
              );
              total += nearest.y;
              count++;
            }
          }
          if (count) nextY += (total / count - tile.y) * Math.min(1, strength * falloff);
        }
        nextY = Math.max(minHeight, Math.min(maxHeight, nextY));
        if (Math.abs(nextY - tile.y) > 0.0001) changes.push({ x: tile.x, z: tile.z, fromY: tile.y, y: nextY });
      }
    }
  }
  return changes;
}
