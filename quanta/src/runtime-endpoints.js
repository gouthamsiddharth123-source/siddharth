function isLocalhost(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function getDefaultAccountApiOrigin(locationLike = {}) {
  const protocol = locationLike.protocol;
  const hostname = locationLike.hostname;
  const origin = locationLike.origin;
  const port = String(locationLike.port || "");
  if (typeof protocol !== "string" || !["http:", "https:"].includes(protocol) ||
      typeof hostname !== "string" || typeof origin !== "string") {
    return "http://localhost:8787";
  }
  if (isLocalhost(hostname) && port === "5173") {
    const host = hostname === "127.0.0.1" ? hostname : "localhost";
    return protocol + "//" + host + ":8787";
  }
  return origin;
}

export function getDefaultMultiplayerSocketUrl(locationLike = {}) {
  const protocol = locationLike.protocol;
  const hostname = locationLike.hostname;
  const host = locationLike.host;
  const port = String(locationLike.port || "");
  if (typeof protocol !== "string" || !["http:", "https:"].includes(protocol) ||
      typeof hostname !== "string" || typeof host !== "string" || !host) {
    return "ws://localhost:8787/multiplayer";
  }
  if (isLocalhost(hostname) && port === "5173") {
    const localHost = hostname === "127.0.0.1" ? hostname : "localhost";
    return "ws://" + localHost + ":8787/multiplayer";
  }
  return (protocol === "https:" ? "wss://" : "ws://") + host + "/multiplayer";
}
