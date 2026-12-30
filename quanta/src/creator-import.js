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

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateCreatorDraftList(value) {
  if (!Array.isArray(value) || value.length > 30) return null;
  const seen = new Set();
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== "string" || !UUID_PATTERN.test(item.id) ||
        seen.has(item.id) || typeof item.name !== "string" || item.name.length > 36 ||
        !Number.isInteger(item.objectCount) || item.objectCount < 0 || item.objectCount > MAX_OBJECTS ||
        !Number.isInteger(item.revision) || item.revision < 1 ||
        typeof item.updatedAt !== "string" || !Number.isFinite(Date.parse(item.updatedAt))) return null;
    seen.add(item.id);
  }
  return value;
}

export function validateCreatorCloudDraft(value) {
  if (!isRecord(value) || typeof value.id !== "string" || !UUID_PATTERN.test(value.id) ||
      !Number.isInteger(value.revision) || value.revision < 1 ||
      !validateCreatorImport({ format: "quanta-creator-project", version: 1, project: value })) return null;
  return value;
}
