const VALID_TYPES = new Set(["box", "sphere", "cylinder", "cone", "torus", "spawn", "checkpoint", "star", "key", "door", "goal", "hazard"]);
const VALID_GENRES = new Set(["Adventure", "Obby", "Racing", "Sandbox", "Social", "Puzzle", "Other"]);
const VALID_COLOR = /^#[0-9a-fA-F]{6}$/;
const MAX_OBJECTS = 120;

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

export function validateCreatorImport(data) {
  if (!isRecord(data) || data.format !== "quanta-creator-project" || data.version !== 1 || !isRecord(data.project)) return null;
  const project = data.project;
  if (typeof project.name !== "string" || project.name.length > 36 ||
      typeof project.description !== "string" || project.description.length > 180 ||
      !VALID_GENRES.has(project.genre) ||
      !Array.isArray(project.objects) || project.objects.length > MAX_OBJECTS) return null;

  for (const item of project.objects) {
    if (!isRecord(item) || !VALID_TYPES.has(item.type) ||
        typeof item.color !== "string" || !VALID_COLOR.test(item.color) ||
        ![item.x, item.y, item.z, item.scale].every(Number.isFinite) ||
        Math.abs(item.x) > 40 || item.y < 0 || item.y > 40 ||
        Math.abs(item.z) > 40 || item.scale < 0.25 || item.scale > 8 ||
        (item.rotationY !== undefined && (!Number.isFinite(item.rotationY) || Math.abs(item.rotationY) > 360)) ||
        (item.name !== undefined && (typeof item.name !== "string" || item.name.length > 28))) return null;
  }
  return project;
}

export function serializeCreatorProject(project) {
  const payload = { format: "quanta-creator-project", version: 1, project };
  if (!validateCreatorImport(payload)) return null;
  try {
    const serialized = JSON.stringify(payload, null, 2);
    return new TextEncoder().encode(serialized).length <= 200000 ? serialized : null;
  } catch {
    return null;
  }
}
