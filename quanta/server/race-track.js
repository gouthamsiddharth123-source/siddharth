import { CatmullRomCurve3, Vector3 } from "three";

// Shared by the Sky Racers renderer and multiplayer validation.
const trackPoints = [
  new Vector3(0, 7, 38),
  new Vector3(25, 10, 29),
  new Vector3(39, 12, 7),
  new Vector3(34, 9, -20),
  new Vector3(12, 8, -39),
  new Vector3(-18, 10, -35),
  new Vector3(-39, 13, -12),
  new Vector3(-35, 9, 18),
  new Vector3(-17, 7, 36)
];
export const raceCurve = new CatmullRomCurve3(trackPoints, true, "catmullrom", 0.35);

export function getRaceTrackPosition(progress, lane = 0, verticalOffset = 0.5) {
  if (![progress, lane, verticalOffset].every(Number.isFinite) || progress < 0 || progress >= 1) {
    throw new TypeError("Invalid race track coordinates");
  }
  const point = raceCurve.getPointAt(progress);
  const tangent = raceCurve.getTangentAt(progress);
  const normal = new Vector3(-tangent.z, 0, tangent.x).normalize();
  point.addScaledVector(normal, lane);
  point.y += verticalOffset;
  return { x: point.x, y: point.y, z: point.z };
}

export function isRacePositionOnTrack(position, progress, lane, tolerance = 1.5) {
  if (!position || ![position.x, position.y, position.z, progress, lane].every(Number.isFinite) ||
      Math.abs(lane) > 3.3 || !Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 3) return false;
  let expected;
  try { expected = getRaceTrackPosition(progress, lane); }
  catch { return false; }
  const horizontalError = Math.hypot(position.x - expected.x, position.z - expected.z);
  const verticalError = Math.abs(position.y - expected.y);
  return horizontalError <= tolerance && verticalError <= 0.25;
}
