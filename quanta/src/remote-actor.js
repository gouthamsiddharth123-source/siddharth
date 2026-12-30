import { normalizeRemotePosition } from "./remote-position.js";

export function normalizeRemoteName(value, fallbackName = "Guest") {
  const rawName = typeof value === "string" ? value : fallbackName;
  return rawName.replace(/[<>\\u0000-\\u001f\\u007f]/g, "").trim().slice(0, 20) || fallbackName;
}

export function normalizeRemoteActor(actor, fallbackName = "Guest") {
  if (!actor || typeof actor !== "object" || Array.isArray(actor)) return null;
  if (typeof actor.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(actor.id)) return null;
  const position = normalizeRemotePosition(actor.position);
  if (!position) return null;
  const rawName = typeof actor.name === "string" ? actor.name : fallbackName;
  const name = rawName.replace(/[<>\u0000-\u001f\u007f]/g, "").trim().slice(0, 20) || fallbackName;
  return { id: actor.id, name, position };
}

export function normalizeRemoteActors(actors, fallbackName = "Guest", selfId = null, limit = 15) {
  if (!Array.isArray(actors) || !Number.isInteger(limit) || limit < 0) return [];
  const seen = new Set();
  const normalized = [];
  for (const actor of actors) {
    if (normalized.length >= limit) break;
    const safeActor = normalizeRemoteActor(actor, fallbackName);
    if (!safeActor || safeActor.id === selfId || seen.has(safeActor.id)) continue;
    seen.add(safeActor.id);
    normalized.push(safeActor);
  }
  return normalized;
}
