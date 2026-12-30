const DEFAULT_OFFSET = 1.5;
const DEFAULT_BOUNDS = 40;

function defaultId() {
  return globalThis.crypto?.randomUUID?.()
    || ("q-copy-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10));
}

/**
 * Creates a detached copy of a Creator Studio object for an in-memory paste.
 * The source is never mutated, and the new position stays inside editor bounds.
 */
export function createPastedDescriptor(source, {
  createId = defaultId,
  offset = DEFAULT_OFFSET,
  bounds = DEFAULT_BOUNDS
} = {}) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const allowedTypes = new Set(["box", "sphere", "cylinder", "cone", "torus", "spawn", "checkpoint", "star", "key", "door", "goal", "hazard"]);
  if (!allowedTypes.has(source.type) || typeof source.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(source.color)) return null;
  if (![source.x, source.y, source.z, source.scale].every(Number.isFinite)) return null;
  if (Math.abs(source.x) > DEFAULT_BOUNDS || source.y < 0 || source.y > DEFAULT_BOUNDS ||
      Math.abs(source.z) > DEFAULT_BOUNDS || source.scale < .25 || source.scale > 8 ||
      source.rotationY !== undefined && (!Number.isFinite(source.rotationY) || Math.abs(source.rotationY) > 360)) return null;
  if (!Number.isFinite(offset) || Math.abs(offset) > bounds || !Number.isFinite(bounds) || bounds <= 0) return null;
  if (typeof createId !== "function") return null;

  const id = createId();
  if (typeof id !== "string" || !id) return null;
  const originalName = typeof source.name === "string" && source.name.trim()
    ? source.name.trim()
    : source.type;
  const name = (originalName.slice(0, 23) + " Copy").slice(0, 28);
  const x = Math.max(-bounds, Math.min(bounds, source.x + offset));

  return {
    ...source,
    id,
    name,
    x
  };
}
