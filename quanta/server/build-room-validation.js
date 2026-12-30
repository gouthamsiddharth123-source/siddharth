export function isBuildAllowedInRoom(roomName) {
  return typeof roomName === "string" && /-w7$/.test(roomName);
}
