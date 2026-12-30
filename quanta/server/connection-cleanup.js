import { removeClientFromRoom } from "./room-membership.js";

export function cleanupDisconnectedClient(clients, rooms, client, notify) {
  if (!client || !clients.has(client)) return false;
  client.connected = false;
  removeClientFromRoom(rooms, client, notify);
  clients.delete(client);
  return true;
}
