// Frame-rate-independent camera follow interpolation shared by player and racer cameras.
export function getFollowCameraBlend(deltaSeconds, response = 6.907755278982137) {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return 0;
  if (!Number.isFinite(response) || response <= 0) return 0;
  const dt = Math.min(deltaSeconds, 0.25);
  return -Math.expm1(-Math.min(response, 40) * dt);
}
