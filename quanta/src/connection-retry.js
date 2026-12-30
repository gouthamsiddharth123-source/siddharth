export function getReconnectDelay(attempt, random = Math.random) {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > 5) return null;
  const baseDelay = Math.min(16000, 1000 * (2 ** (attempt - 1)));
  let sample = 0.5;
  if (typeof random === "function") {
    try { sample = random(); } catch { sample = 0.5; }
  }
  const normalizedSample = Number.isFinite(sample) ? Math.min(1, Math.max(0, sample)) : 0.5;
  const jitter = 0.8 + normalizedSample * 0.4;
  return Math.round(baseDelay * jitter);
}
