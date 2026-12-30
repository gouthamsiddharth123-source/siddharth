export const ROOM_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,23}$/;
export const MAX_PLAYERS_PER_ROOM = 16;
export const MAX_COORDINATE = 200;
export const OBJECTIVE_KEY_PATTERN = /^[a-z0-9][a-z0-9:_-]{2,63}$/;
export const BUILD_BLOCK_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
export const MAX_BUILD_BLOCKS_PER_ROOM = 48;
export const MAX_RACE_SPEED = 40;
export const QUICK_CHAT_MESSAGES = Object.freeze({
  hello: "Hello!",
  follow: "Follow me!",
  build: "Let's build!",
  gg: "Good game!",
  thanks: "Thanks!",
  help: "Can you help?",
  ready: "Ready?",
  wait: "Wait here!",
  nice: "Nice work!"
});

const OBJECTIVE_INDEX_LIMITS = Object.freeze({
  "0:crystal": 8,
  "1:shard": 10,
  "3:crate": 8,
  "4:rune": 5,
  "5:pearl": 8,
  "6:core": 6
});

export function isSupportedObjectiveKey(key) {
  if (typeof key !== "string" || !OBJECTIVE_KEY_PATTERN.test(key)) return false;
  const match = /^world(0|1|3|4|5|6):(crystal|shard|crate|rune|pearl|core):(\d+)$/.exec(key);
  if (!match) return false;
  const limit = OBJECTIVE_INDEX_LIMITS[`${match[1]}:${match[2]}`];
  const index = Number(match[3]);
  return Number.isSafeInteger(index) && index >= 0 && index < limit;
}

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
    let source;
    if (typeof raw === "string") {
      if (Buffer.byteLength(raw, "utf8") > 2048) return null;
      source = raw;
    } else if (Buffer.isBuffer(raw)) {
      if (raw.length > 2048) return null;
      source = raw.toString("utf8");
    } else {
      return null;
    }
    const message = JSON.parse(source);
    if (!message || typeof message !== "object" || Array.isArray(message)) return null;
    if (message.type === "join") {
      const room = normalizeRoomId(message.room);
      if (!room) return null;
      const token = message.token === undefined ? null : (typeof message.token === "string" && /^[A-Za-z0-9_-]{30,80}$/.test(message.token) ? message.token : false);
      if (token === false) return null;
      return token ? { type: "join", room, name: normalizeDisplayName(message.name), token } : { type: "join", room, name: normalizeDisplayName(message.name) };
    }
    if (message.type === "quick-chat") {
      return typeof message.key === "string" && Object.hasOwn(QUICK_CHAT_MESSAGES, message.key)
        ? { type: "quick-chat", key: message.key } : null;
    }
    if (message.type === "move") {
      const position = normalizeMovement(message.position);
      return position ? { type: "move", position } : null;
    }
    if (message.type === "race") {
      const position = normalizeMovement(message.position);
      const { progress, lane, speed } = message;
      if (!position || !Number.isFinite(progress) || progress < 0 || progress >= 1 || !Number.isFinite(lane) || Math.abs(lane) > 3.3 || !Number.isFinite(speed) || speed < 0 || speed > MAX_RACE_SPEED) return null;
      // Lap totals are server-owned and intentionally omitted from the
      // normalized client message, including for older clients that send them.
      return { type: "race", position, progress, lane, speed };
    }
    if (message.type === "objective") {
      if (message.action !== "collect" || typeof message.key !== "string" || !isSupportedObjectiveKey(message.key)) return null;
      return { type: "objective", action: "collect", key: message.key };
    }
    if (message.type === "build") {
      if (message.action === "remove") {
        return typeof message.id === "string" && BUILD_BLOCK_ID_PATTERN.test(message.id)
          ? { type: "build", action: "remove", id: message.id } : null;
      }
      if (message.action === "place") {
        const block = message.block;
        if (!block || typeof block !== "object" || Array.isArray(block)) return null;
        const { id, x, y, z, shape, colour } = block;
        if (typeof id !== "string" || !BUILD_BLOCK_ID_PATTERN.test(id)) return null;
        if (![x, y, z].every(Number.isFinite) || Math.abs(x) > 37 || Math.abs(z) > 37 || y < 0.45 || y > 35) return null;
        if (!Number.isInteger(shape) || shape < 0 || shape > 2 || !Number.isInteger(colour) || colour < 0 || colour > 4) return null;
        return { type: "build", action: "place", block: { id, x, y, z, shape, colour } };
      }
      return null;
    }
    if (message.type === "leave") return { type: "leave" };
    return null;
  } catch {
    return null;
  }
}
