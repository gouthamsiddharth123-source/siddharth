export const ROOM_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,23}$/;
export const MAX_PLAYERS_PER_ROOM = 16;
export const MAX_COORDINATE = 200;
export const OBJECTIVE_KEY_PATTERN = /^[a-z0-9][a-z0-9:_-]{2,63}$/;

export function normalizeRoomId(value) {
  if (typeof value !== "string") return null;
  const room = value.trim().toLowerCase();
  return ROOM_ID_PATTERN.test(room) ? room : null;
}

export function normalizeDisplayName(value) {
  if (typeof value !== "string") return "Explorer";
  const name = value.replace(/[\x00-\x1f\x7f<>]/g, "").trim().slice(0, 20);
  return name || "Explorer";
}

export function normalizeMovement(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { x, y, z, yaw } = value;
  if (![x, y, z, yaw].every(Number.isFinite)) return null;
  if (Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE || Math.abs(z) > MAX_COORDINATE) return null;
  if (Math.abs(yaw) > Math.PI * 4) return null;
  return { x, y, z, yaw };
}

export function parseClientMessage(raw) {
  try {
    const message = JSON.parse(typeof raw === "string" ? raw : raw.toString("utf8"));
    if (!message || typeof message !== "object" || Array.isArray(message)) return null;
    if (message.type === "join") {
      const room = normalizeRoomId(message.room);
      if (!room) return null;
      return { type: "join", room, name: normalizeDisplayName(message.name) };
    }
    if (message.type === "move") {
      const position = normalizeMovement(message.position);
      return position ? { type: "move", position } : null;
    }
    if (message.type === "objective") {
      if (message.action !== "collect" || typeof message.key !== "string" || !OBJECTIVE_KEY_PATTERN.test(message.key)) return null;
      return { type: "objective", action: "collect", key: message.key };
    }
    if (message.type === "leave") return { type: "leave" };
    return null;
  } catch {
    return null;
  }
}
