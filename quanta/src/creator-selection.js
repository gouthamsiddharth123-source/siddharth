const DEFAULT_HORIZONTAL_BOUND = 40;
const DEFAULT_MIN_Y = 0;
const DEFAULT_MAX_Y = 40;

/**
 * Clamp one translation for a whole selected group. Applying the same
 * returned delta to every member preserves spacing and prevents clipping
 * any member outside the Creator Studio movement bounds.
 */
export function clampGroupTranslation(items, delta, {
  horizontalBound = DEFAULT_HORIZONTAL_BOUND,
  minY = DEFAULT_MIN_Y,
  maxY = DEFAULT_MAX_Y
} = {}) {
  if (!Array.isArray(items) || items.length === 0 || !delta || typeof delta !== "object") return null;
  if (![horizontalBound, minY, maxY, delta.x, delta.y, delta.z].every(Number.isFinite)) return null;
  if (horizontalBound <= 0 || minY > maxY) return null;

  let minX = -horizontalBound;
  let maxX = horizontalBound;
  let minZ = -horizontalBound;
  let maxZ = horizontalBound;
  let minDeltaY = -Infinity;
  let maxDeltaY = Infinity;

  for (const item of items) {
    if (!item || ![item.x, item.y, item.z].every(Number.isFinite)) return null;
    if (item.x < -horizontalBound || item.x > horizontalBound ||
        item.z < -horizontalBound || item.z > horizontalBound ||
        item.y < minY || item.y > maxY) return null;
    minX = Math.max(minX, -horizontalBound - item.x);
    maxX = Math.min(maxX, horizontalBound - item.x);
    minZ = Math.max(minZ, -horizontalBound - item.z);
    maxZ = Math.min(maxZ, horizontalBound - item.z);
    minDeltaY = Math.max(minDeltaY, minY - item.y);
    maxDeltaY = Math.min(maxDeltaY, maxY - item.y);
  }

  if (minX > maxX || minZ > maxZ || minDeltaY > maxDeltaY) return null;
  const clamp = (value, lower, upper) => Math.max(lower, Math.min(upper, value));
  return {
    x: clamp(delta.x, minX, maxX),
    y: clamp(delta.y, minDeltaY, maxDeltaY),
    z: clamp(delta.z, minZ, maxZ)
  };
}
