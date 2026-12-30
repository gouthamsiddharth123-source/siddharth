export function isMovementAllowedInRoom(roomName) {
  return typeof roomName === "string" && !/-w2$/.test(roomName);
}
