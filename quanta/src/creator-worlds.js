export function filterCreatorWorlds(worlds, ownerName) {
  if (!Array.isArray(worlds) || typeof ownerName !== "string" || !ownerName.trim()) return [];
  const owner = ownerName.trim().toLowerCase();
  return worlds.filter((world) =>
    world && typeof world.ownerName === "string" && world.ownerName.trim().toLowerCase() === owner
  );
}

export function summarizeCreatorWorlds(worlds, ownerName) {
  const ownedWorlds = filterCreatorWorlds(worlds, ownerName);
  const genreCounts = {};
  let objectCount = 0;
  let latestUpdatedAt = null;
  let latestTimestamp = -Infinity;

  for (const world of ownedWorlds) {
    const count = Number.isInteger(world.objectCount) && world.objectCount > 0 ? world.objectCount : 0;
    objectCount += count;

    const genre = typeof world.genre === "string" && world.genre.trim() ? world.genre.trim() : "Other";
    const nextCount = (Object.hasOwn(genreCounts, genre) ? genreCounts[genre] : 0) + 1;
    Object.defineProperty(genreCounts, genre, {
      value: nextCount,
      enumerable: true,
      configurable: true,
      writable: true
    });

    const updatedAt = typeof world.updatedAt === "string" ? world.updatedAt : world.publishedAt;
    const timestamp = typeof updatedAt === "string" ? Date.parse(updatedAt) : NaN;
    if (Number.isFinite(timestamp) && timestamp > latestTimestamp) {
      latestTimestamp = timestamp;
      latestUpdatedAt = updatedAt;
    }
  }

  return {
    worldCount: ownedWorlds.length,
    objectCount,
    genreCounts,
    latestUpdatedAt
  };
}

export function removeCreatorWorld(worlds, worldId, ownerName) {
  if (!Array.isArray(worlds) || typeof worldId !== "string" || !worldId ||
      typeof ownerName !== "string" || !ownerName.trim()) {
    return Array.isArray(worlds) ? worlds.slice() : [];
  }
  const owner = ownerName.trim().toLowerCase();
  return worlds.filter((world) => !(
    world && world.id === worldId &&
    typeof world.ownerName === "string" &&
    world.ownerName.trim().toLowerCase() === owner
  ));
}
