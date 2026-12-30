export function getRoomJoinRejection({
  clientId,
  currentRoom,
  destinationRoom,
  roomCount,
  maxRooms,
  maxPlayersPerRoom,
}) {
  if (destinationRoom && destinationRoom.size >= maxPlayersPerRoom && !destinationRoom.has(clientId)) {
    return "room_full";
  }
  const leavingLastPlayer = currentRoom?.size === 1;
  if (!destinationRoom && roomCount >= maxRooms && !leavingLastPlayer) {
    return "server_full";
  }
  return null;
}
