export function normalizeMultiplayerAddress(address) {
  if (typeof address !== "string" || address.length > 2048) return null;
  let target;
  try { target = new URL(address.trim()); } catch { return null; }
  if (!["ws:", "wss:"].includes(target.protocol)) return null;
  if (!target.hostname || target.username || target.password || target.hash) return null;
  return target.href;
}
