// Retract immediately when geometry blocks the camera; recover gradually when clear.
export function getCameraOcclusionDistance(currentDistance, safeDistance, deltaSeconds, recoveryRate = 3.5) {
  const safe = Number.isFinite(safeDistance) ? Math.max(1.35, safeDistance) : 1.35;
  const current = Number.isFinite(currentDistance) ? Math.max(1.35, currentDistance) : safe;
  if (safe < current) return safe;
  const dt = Number.isFinite(deltaSeconds) ? Math.max(0, Math.min(0.1, deltaSeconds)) : 0;
  const rate = Number.isFinite(recoveryRate) ? Math.max(0, Math.min(12, recoveryRate)) : 3.5;
  return current + (safe - current) * (1 - Math.exp(-rate * dt));
}
