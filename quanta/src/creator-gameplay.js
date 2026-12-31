const AXES = new Set(["x", "y", "z"]);

export function getCreatorPlaytestMotionPosition(basePosition, elapsedSeconds, {
  axis = "x",
  amplitude = 3,
  frequency = 1,
  phase = 0,
  bounds = 40
} = {}) {
  if (!basePosition || typeof basePosition !== "object" || Array.isArray(basePosition) ||
      ![basePosition.x, basePosition.y, basePosition.z, elapsedSeconds, amplitude, frequency, phase, bounds].every(Number.isFinite) ||
      !AXES.has(axis) || elapsedSeconds < 0 || amplitude < 0 || amplitude > 8 ||
      frequency < 0 || frequency > 4 || bounds < 1 || bounds > 100 ||
      Math.abs(basePosition.x) > bounds || Math.abs(basePosition.z) > bounds ||
      basePosition.y < 0 || basePosition.y > bounds) return null;

  const offset = Math.sin(elapsedSeconds * frequency + phase) * amplitude;
  return {
    x: axis === "x" ? Math.max(-bounds, Math.min(bounds, basePosition.x + offset)) : basePosition.x,
    y: axis === "y" ? Math.max(0, Math.min(bounds, basePosition.y + offset)) : basePosition.y,
    z: axis === "z" ? Math.max(-bounds, Math.min(bounds, basePosition.z + offset)) : basePosition.z
  };
}

export function createCreatorPlaytestMotion(mesh, index = 0) {
  if (!mesh || !mesh.userData || !Number.isInteger(index) || index < 0) return null;
  const name = typeof mesh.userData.name === "string" ? mesh.userData.name.trim().toLowerCase() : "";
  const type = mesh.userData.type;
  if (type === "box" && name === "moving platform") {
    return {
      origin: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
      axis: "x",
      amplitude: 3,
      frequency: 0.85,
      phase: (index % 8) * 0.55
    };
  }
  if (type === "hazard" && name === "moving hazard") {
    return {
      origin: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
      axis: "z",
      amplitude: 4,
      frequency: 1.15,
      phase: (index % 8) * 0.7
    };
  }
  return null;
}
