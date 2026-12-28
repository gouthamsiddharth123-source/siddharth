export function findSpawnHeight(x, z, markerY, platforms, { radius = 0.36, maxVerticalDistance = 2.75 } = {}) {
  if (![x, z, markerY, radius, maxVerticalDistance].every(Number.isFinite) || radius < 0 || maxVerticalDistance < 0) return 0;
  let bestHeight = 0;
  let bestDistance = Infinity;

  for (const platform of Array.isArray(platforms) ? platforms : []) {
    if (!platform || typeof platform !== "object") continue;
    const { minX, maxX, minZ, maxZ, top } = platform;
    if (![minX, maxX, minZ, maxZ, top].every(Number.isFinite) || minX > maxX || minZ > maxZ) continue;
    if (x + radius <= minX || x - radius >= maxX || z + radius <= minZ || z - radius >= maxZ) continue;

    const distance = Math.abs(top - markerY);
    if (distance > maxVerticalDistance || distance > bestDistance || (distance === bestDistance && top <= bestHeight)) continue;
    bestDistance = distance;
    bestHeight = Math.max(0, top);
  }

  return bestHeight;
}

export function clampPlayCameraDistance(value, { minimum = 4, maximum = 14, fallback = 7 } = {}) {
  if (![minimum, maximum, fallback].every(Number.isFinite) || minimum < 1 || maximum < minimum || fallback < minimum || fallback > maximum) return 7;
  if (!Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, value));
}
