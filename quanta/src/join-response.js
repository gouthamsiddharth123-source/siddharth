export function isExpectedJoinResponse(requestedRoom, responseRoom) {
  return typeof requestedRoom === "string" &&
    requestedRoom.length > 0 &&
    typeof responseRoom === "string" &&
    responseRoom === requestedRoom;
}
