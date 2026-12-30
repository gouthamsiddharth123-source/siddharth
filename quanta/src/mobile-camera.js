export function getCameraDragDelta(dx, dy, sensitivity = 1) {
  const scale = Number.isFinite(sensitivity) ? Math.max(0, sensitivity) : 1;
  return {
    yaw: (Number.isFinite(dx) ? dx : 0) * 0.004 * scale,
    pitch: (Number.isFinite(dy) ? dy : 0) * 0.003 * scale
  };
}
