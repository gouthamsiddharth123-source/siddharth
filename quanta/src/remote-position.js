export const MAX_REMOTE_COORDINATE = 200;
export const MAX_REMOTE_YAW = Math.PI * 4;
export function normalizeRemotePosition(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { x, y, z, yaw } = value;
  if (![x, y, z, yaw].every(Number.isFinite)) return null;
  if ([x, y, z].some((coordinate) => Math.abs(coordinate) > MAX_REMOTE_COORDINATE)) return null;
  if (Math.abs(yaw) > MAX_REMOTE_YAW) return null;
  return { x, y, z, yaw };
}
