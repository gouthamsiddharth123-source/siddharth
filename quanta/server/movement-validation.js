export function isMovementWithinAllowance(previous, next, elapsedSeconds, maxSpeed = 35, graceDistance = 2.5) {
  if (!previous || !next || typeof previous !== "object" || typeof next !== "object" ||
      ![previous.x, previous.y, previous.z, next.x, next.y, next.z, elapsedSeconds, maxSpeed, graceDistance].every(Number.isFinite) ||
      elapsedSeconds < 0 || elapsedSeconds > 2 || maxSpeed < 0 || graceDistance < 0) return false;
  const distance = Math.hypot(next.x - previous.x, next.y - previous.y, next.z - previous.z);
  const allowedDistance = graceDistance + maxSpeed * elapsedSeconds;
  return Number.isFinite(distance) && distance <= allowedDistance;
}
