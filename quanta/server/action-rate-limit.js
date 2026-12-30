export function consumeActionRateLimit(client, now = Date.now(), limit = 12, windowMs = 1000) {
  if (!client || typeof client !== "object" || !Number.isFinite(now) ||
      !Number.isInteger(limit) || limit < 1 || !Number.isFinite(windowMs) || windowMs <= 0) return false;
  if (!Number.isFinite(client.actionWindow) || now - client.actionWindow >= windowMs || now < client.actionWindow) {
    client.actionWindow = now;
    client.actionCount = 0;
  }
  if (!Number.isInteger(client.actionCount) || client.actionCount < 0) client.actionCount = 0;
  if (client.actionCount >= limit) return false;
  client.actionCount += 1;
  return true;
}
