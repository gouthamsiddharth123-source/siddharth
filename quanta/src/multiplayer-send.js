export function sendMultiplayerMessage(socket, message, openState = 1) {
  if (!socket || socket.readyState !== openState || typeof socket.send !== "function") return false;
  let payload;
  try { payload = JSON.stringify(message); } catch { return false; }
  if (typeof payload !== "string") return false;
  try {
    socket.send(payload);
    return true;
  } catch {
    return false;
  }
}
