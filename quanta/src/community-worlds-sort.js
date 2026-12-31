const VALID_SORTS = new Set(["newest", "updated", "name", "objects"]);

function safeText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function timestamp(value) {
  if (typeof value !== "string" || !value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function worldTime(world, mode) {
  if (!world || typeof world !== "object") return 0;
  if (mode === "updated") {
    return timestamp(world.updatedAt) || timestamp(world.publishedAt);
  }
  return timestamp(world.publishedAt);
}

function objectCount(world) {
  return Number.isInteger(world?.objectCount) && world.objectCount >= 0
    ? world.objectCount
    : 0;
}

function compareNames(left, right) {
  return safeText(left?.name).localeCompare(safeText(right?.name), "en", {
    sensitivity: "base",
    numeric: true
  });
}

// Return a sorted copy; never mutate API data or rely on unstable sort ties.
export function sortCommunityWorlds(worlds, sortBy = "newest") {
  if (!Array.isArray(worlds)) return [];
  const mode = VALID_SORTS.has(sortBy) ? sortBy : "newest";
  return worlds
    .map((world, index) => ({ world, index }))
    .sort((left, right) => {
      const a = left.world;
      const b = right.world;
      let order = 0;

      if (mode === "name") {
        order = compareNames(a, b);
      } else if (mode === "objects") {
        order = objectCount(b) - objectCount(a);
      } else {
        order = worldTime(b, mode) - worldTime(a, mode);
      }

      if (order !== 0) return order;
      order = compareNames(a, b);
      if (order !== 0) return order;
      const idOrder = safeText(a?.id).localeCompare(safeText(b?.id), "en");
      return idOrder || left.index - right.index;
    })
    .map(({ world }) => world);
}
