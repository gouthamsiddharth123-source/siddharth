const VALID_GENRES = new Set(["Adventure", "Obby", "Racing", "Sandbox", "Social", "Puzzle", "Other"]);
const VALID_TYPES = new Set(["box", "sphere", "cylinder", "cone", "torus", "spawn", "checkpoint", "star", "key", "door", "goal", "hazard"]);
const VALID_COLOR = /^#[0-9a-fA-F]{6}$/;

export function validateWorldForPublishing(project) {
  const errors = [], warnings = [];
  if (!project || typeof project !== "object" || Array.isArray(project)) return { valid:false, errors:["Project data is missing or invalid."], warnings };
  const name = typeof project.name === "string" ? project.name.trim() : "";
  if (!name) errors.push("Add a world name.");
  if (name.length > 36) errors.push("World name must be 36 characters or fewer.");
  if (typeof project.description !== "string" || project.description.length > 180) errors.push("Description must be text with at most 180 characters.");
  if (!VALID_GENRES.has(project.genre)) errors.push("Choose a supported world genre.");
  if (!Array.isArray(project.objects)) { errors.push("Scene objects are missing."); return { valid:false, errors, warnings }; }
  if (project.objects.length > 120) errors.push("A world can contain at most 120 scene objects.");
  if (!project.objects.length) errors.push("Add at least one scene object.");
  const ids = new Set(); let spawns = 0, goals = 0;
  for (const [index, object] of project.objects.entries()) {
    const label = "Scene item " + (index + 1);
    if (!object || typeof object !== "object" || Array.isArray(object) || !VALID_TYPES.has(object.type)) {
      errors.push(label + " has an unsupported object type.");
      continue;
    }
    if (typeof object.id !== "string" || !object.id.trim() || ids.has(object.id)) errors.push(label + " has a missing or duplicate ID.");
    else ids.add(object.id);
    if (![object.x,object.y,object.z,object.scale,object.rotationY].every(Number.isFinite) ||
        Math.abs(object.x) > 40 || object.y < 0 || object.y > 40 ||
        Math.abs(object.z) > 40 || object.scale < 0.25 || object.scale > 8 ||
        Math.abs(object.rotationY) > 360) {
      errors.push(label + " has invalid or out-of-bounds transform values.");
    }
    if (typeof object.color !== "string" || !VALID_COLOR.test(object.color)) errors.push(label + " has an invalid colour.");
    if (object.type === "spawn") spawns++;
    if (object.type === "goal") goals++;
  }
  if (!spawns) errors.push("Add a player spawn point.");
  if (!goals) errors.push("Add a goal so players can finish the world.");
  if (spawns > 1) warnings.push("Multiple spawn points are present; check the intended starting location.");
  if (!project.objects.some(object => object && object.type === "checkpoint")) warnings.push("No checkpoints found. Longer worlds may be harder to replay.");
  return { valid:errors.length===0, errors, warnings };
}

export function validatePlaytestEvidence(record, requiredStars = 0) {
  const errors = [], warnings = [];
  const completions = Number.isInteger(record?.completions) && record.completions >= 0 ? record.completions : 0;
  const bestStars = Number.isInteger(record?.bestStars) && record.bestStars >= 0 ? record.bestStars : 0;
  if (completions < 1) errors.push("Complete at least one playtest before publishing.");
  if (completions > 0 && Number.isInteger(requiredStars) && requiredStars > 0 && bestStars < requiredStars) {
    warnings.push("Your best playtest collected " + bestStars + " of " + requiredStars + " stars.");
  }
  return { valid: errors.length === 0, errors, warnings, completions, bestStars };
}
