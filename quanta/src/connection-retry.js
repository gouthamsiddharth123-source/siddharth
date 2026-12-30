export function getReconnectDelay(attempt) {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > 5) return null;
  return Math.min(16000, 1000 * (2 ** (attempt - 1)));
}
