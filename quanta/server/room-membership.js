export function removeClientFromRoom(rooms, client, notify = () => {}) {
  if (!client || !client.room) return false;
  const roomName = client.room;
  const room = rooms.get(roomName);
  if (room) {
    room.delete(client.id);
    room.racers?.delete(client.id);
    for (const peer of room.values()) notify(peer, { type: "player-left", id: client.id });
    if (room.size === 0) rooms.delete(roomName);
  }
  client.room = null;
  return true;
}
