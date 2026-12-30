const MAX_PROJECT_STATS = 200;
const MAX_PLAYTEST_SECONDS = 24 * 60 * 60;
const MAX_PLAYTEST_STARS = 120;

function validTime(value) {
  return Number.isFinite(value) && value >= 0 && value <= MAX_PLAYTEST_SECONDS;
}

function validCount(value, maximum) {
  return Number.isInteger(value) && value >= 0 && value <= maximum;
}

function normalizeRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const bestTime = validTime(value.bestTime) ? value.bestTime : null;
  const lastTime = validTime(value.lastTime) ? value.lastTime : null;
  const starsCollected = validCount(value.starsCollected, MAX_PLAYTEST_STARS) ? value.starsCollected : 0;
  const bestStars = validCount(value.bestStars, MAX_PLAYTEST_STARS)
    ? Math.max(starsCollected, value.bestStars)
    : starsCollected;
  const completions = validCount(value.completions, 1000000)
    ? value.completions
    : (bestTime !== null || lastTime !== null ? 1 : 0);
  const timestamp = typeof value.completedAt === "string" && Number.isFinite(Date.parse(value.completedAt))
    ? new Date(value.completedAt).toISOString()
    : null;
  if (bestTime === null && lastTime === null && completions === 0) return null;
  return { bestTime, lastTime, starsCollected, bestStars, completions, completedAt: timestamp };
}

/**
 * Reads the local per-project playtest records safely.
 * Keeps only the most recently completed 200 projects to bound browser storage.
 */
export function normalizePlaytestStats(value, limit = MAX_PROJECT_STATS) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const safeLimit = Number.isInteger(limit) ? Math.max(1, Math.min(MAX_PROJECT_STATS, limit)) : MAX_PROJECT_STATS;
  const entries = Object.entries(value)
    .filter(([projectId]) => typeof projectId === "string" && projectId.length > 0 && projectId.length <= 128)
    .map(([projectId, record]) => [projectId, normalizeRecord(record)])
    .filter(([, record]) => record !== null)
    .sort((a, b) => Date.parse(b[1].completedAt || 0) - Date.parse(a[1].completedAt || 0))
    .slice(0, safeLimit);
  return Object.fromEntries(entries);
}

/**
 * Adds a completed playtest while preserving each project's personal best.
 * Invalid input is rejected rather than silently corrupting the saved record.
 */
export function updatePlaytestStats(value, projectId, elapsedSeconds, starsCollected, completedAt = new Date().toISOString()) {
  if (typeof projectId !== "string" || !projectId || projectId.length > 128) {
    throw new TypeError("A valid project ID is required.");
  }
  if (!validTime(elapsedSeconds)) throw new RangeError("Playtest time must be between 0 and 86400 seconds.");
  if (!validCount(starsCollected, MAX_PLAYTEST_STARS)) {
    throw new RangeError("Collected stars must be an integer between 0 and 120.");
  }
  const timestamp = typeof completedAt === "string" && Number.isFinite(Date.parse(completedAt))
    ? new Date(completedAt).toISOString()
    : new Date().toISOString();
  const records = normalizePlaytestStats(value);
  const previous = records[projectId] || { bestTime: null, lastTime: null, starsCollected: 0, bestStars: 0, completions: 0, completedAt: null };
  const isBest = previous.bestTime === null || elapsedSeconds < previous.bestTime;
  const record = {
    bestTime: isBest ? elapsedSeconds : previous.bestTime,
    lastTime: elapsedSeconds,
    starsCollected,
    bestStars: Math.max(previous.bestStars, starsCollected),
    completions: Math.min(1000000, previous.completions + 1),
    completedAt: timestamp
  };
  records[projectId] = record;
  const bounded = normalizePlaytestStats(records);
  return { records: bounded, record: bounded[projectId], isBest };
}
