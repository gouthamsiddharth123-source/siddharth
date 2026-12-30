export function getJoystickDirections(dx, dy, radius, deadzone = 0.22) {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 1;
  const x = Number.isFinite(dx) ? dx / safeRadius : 0;
  const y = Number.isFinite(dy) ? dy / safeRadius : 0;
  if (Math.hypot(x, y) < deadzone) return { up: false, down: false, left: false, right: false };
  return {
    up: y < -deadzone,
    down: y > deadzone,
    left: x < -deadzone,
    right: x > deadzone
  };
}
