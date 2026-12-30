import { normalizeRemotePosition } from "./remote-position.js";

export function normalizeRemoteActor(actor, fallbackName = "Guest") {
  if (!actor || typeof actor !== "object" || Array.isArray(actor)) return null;
  if (typeof actor.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(actor.id)) return null;
  const position = normalizeRemotePosition(actor.position);
  if (!position) return null;
  const rawName = typeof actor.name === "string" ? actor.name : fallbackName;
  const name = rawName.replace(/[<>\u0000-\u001f\u007f]/g, "").trim().slice(0, 20) || fallbackName;
  return { id: actor.id, name, position };
}
