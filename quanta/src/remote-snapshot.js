import { normalizeRemotePosition } from "./remote-position.js";

export const REMOTE_SNAPSHOT_BUFFER_LIMIT = 8;
export const REMOTE_INTERPOLATION_DELAY_MS = 100;

export function createRemoteSnapshotBuffer() {
  return { items: [], lastSequence: -1 };
}

export function pushRemoteSnapshot(buffer, position, {
  sequence,
  receivedAt = 0,
  maxSnapshots = REMOTE_SNAPSHOT_BUFFER_LIMIT
} = {}) {
  if (!buffer || !Array.isArray(buffer.items) || !Number.isSafeInteger(buffer.lastSequence) ||
      !Number.isFinite(receivedAt) || receivedAt < 0 ||
      !Number.isInteger(maxSnapshots) || maxSnapshots < 2 || maxSnapshots > 32) return false;

  const normalized = normalizeRemotePosition(position);
  if (!normalized) return false;
  const previous = buffer.items.at(-1);
  const nextSequence = sequence === undefined ? buffer.lastSequence + 1 : sequence;
  if (!Number.isSafeInteger(nextSequence) || nextSequence < 0 || nextSequence <= buffer.lastSequence) return false;
  if (previous && receivedAt < previous.receivedAt) return false;

  buffer.items.push({ ...normalized, sequence: nextSequence, receivedAt });
  buffer.lastSequence = nextSequence;
  if (buffer.items.length > maxSnapshots) buffer.items.splice(0, buffer.items.length - maxSnapshots);
  return true;
}

function interpolateAngle(from, to, alpha) {
  const delta = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + delta * alpha;
}

export function sampleRemoteSnapshot(buffer, renderAt) {
  if (!buffer || !Array.isArray(buffer.items) || buffer.items.length === 0 ||
      !Number.isFinite(renderAt) || renderAt < 0) return null;
  const snapshots = buffer.items;
  if (renderAt <= snapshots[0].receivedAt) {
    const { x, y, z, yaw } = snapshots[0];
    return { x, y, z, yaw };
  }

  for (let index = 1; index < snapshots.length; index += 1) {
    const next = snapshots[index];
    if (renderAt > next.receivedAt) continue;
    const previous = snapshots[index - 1];
    const span = next.receivedAt - previous.receivedAt;
    const alpha = span > 0 ? Math.max(0, Math.min(1, (renderAt - previous.receivedAt) / span)) : 1;
    return {
      x: previous.x + (next.x - previous.x) * alpha,
      y: previous.y + (next.y - previous.y) * alpha,
      z: previous.z + (next.z - previous.z) * alpha,
      yaw: interpolateAngle(previous.yaw, next.yaw, alpha)
    };
  }

  const latest = snapshots[snapshots.length - 1];
  return { x: latest.x, y: latest.y, z: latest.z, yaw: latest.yaw };
}
