export function createJoinSyncMessage({ active, world, player, yaw, raceState }) {
  if (active !== true) return null;
  if (world === 2) return raceState && typeof raceState === "object" ? { type: "race", ...raceState } : null;
  if (!player?.position || ![player.position.x, player.position.y, player.position.z, yaw].every(Number.isFinite)) return null;
  return { type: "move", position: { x: player.position.x, y: player.position.y, z: player.position.z, yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)) } };
}
