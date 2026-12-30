const MAX_DELTA_SECONDS = 0.1;
const DEFAULT_RESPONSE = 14;

export function getRemoteInterpolationAlpha(deltaSeconds, response = DEFAULT_RESPONSE) {
  const dt = Number.isFinite(deltaSeconds) ? Math.max(0, Math.min(MAX_DELTA_SECONDS, deltaSeconds)) : 0;
  const rate = Number.isFinite(response) ? Math.max(0, Math.min(60, response)) : DEFAULT_RESPONSE;
  if (dt === 0 || rate === 0) return 0;
  return 1 - Math.exp(-rate * dt);
}
