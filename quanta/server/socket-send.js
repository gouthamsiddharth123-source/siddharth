export function sendSocketMessage(socket, message, openState = 1) {
  try {
    if (!socket || socket.readyState !== openState || typeof socket.send !== "function") return false;
    const payload = JSON.stringify(message);
    if (typeof payload !== "string") return false;
    socket.send(payload);
    return true;
  } catch {
    return false;
  }
}
