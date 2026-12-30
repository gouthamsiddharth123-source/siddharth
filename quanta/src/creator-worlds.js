export function filterCreatorWorlds(worlds, ownerName) {
  if (!Array.isArray(worlds) || typeof ownerName !== "string" || !ownerName.trim()) return [];
  const owner = ownerName.trim().toLowerCase();
  return worlds.filter((world) =>
    world && typeof world.ownerName === "string" && world.ownerName.trim().toLowerCase() === owner
  );
}
