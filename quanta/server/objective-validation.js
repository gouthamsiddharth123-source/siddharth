import { isSupportedObjectiveKey } from "./protocol.js";

export function isObjectiveAllowedInRoom(key, roomName) {
  if (!isSupportedObjectiveKey(key) || typeof roomName !== "string") return false;
  const objectiveWorld = /^world([0-7]):/.exec(key);
  const roomWorld = /-w([0-7])$/.exec(roomName);
  return !!objectiveWorld && !!roomWorld && objectiveWorld[1] === roomWorld[1];
}
