export function getExistingRoomForRejoin(rooms, client, requestedRoom) {
  if (!client || typeof requestedRoom !== "string" || !requestedRoom) return null;
  if (client.room !== requestedRoom) return null;
  const room = rooms.get(requestedRoom);
  return room?.has(client.id) ? room : null;
}
