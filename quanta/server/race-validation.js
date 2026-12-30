export function isRaceStateAllowed(previous, next, now) {
  if (!next || typeof next !== "object" ||
      ![next.progress, next.lane, next.speed, next.laps, now].every(Number.isFinite) ||
      !Number.isInteger(next.laps) || next.progress < 0 || next.progress >= 1 ||
      Math.abs(next.lane) > 3.3 || next.speed < 0 || next.speed > 40 ||
      !next.position || typeof next.position !== "object" ||
      ![next.position.x, next.position.y, next.position.z].every(Number.isFinite)) return false;

  if (!previous) return next.laps === 0 && next.progress <= 0.025 && next.speed <= 5;
  if (typeof previous !== "object" ||
      ![previous.progress, previous.lane, previous.speed, previous.laps, previous.updatedAt].every(Number.isFinite) ||
      !Number.isInteger(previous.laps) || previous.progress < 0 || previous.progress >= 1 ||
      Math.abs(previous.lane) > 3.3 || previous.speed < 0 || previous.speed > 40 ||
      !previous.position || typeof previous.position !== "object" ||
      ![previous.position.x, previous.position.y, previous.position.z].every(Number.isFinite)) return false;

  // A backwards server clock must not create repeated zero-time progress
  // allowances. Reject this update until the clock catches up.
  if (now < previous.updatedAt) return false;
  const elapsed = Math.min(2, (now - previous.updatedAt) / 1000);
  const lapDelta = next.laps - previous.laps;
  const wrappedProgress = next.progress - previous.progress;
  const travelled = lapDelta === 1 ? (1 - previous.progress) + next.progress : wrappedProgress;
  // Progress is advanced using the current speed before any boost-gate bonus.
  // Bound distance by the faster accepted endpoint speed rather than the global
  // speed cap, so a client cannot claim full-speed progress while stationary.
  const maxTravel = (Math.max(previous.speed, next.speed) * elapsed / 260) + 0.0015;
  const positionDelta = Math.hypot(
    next.position.x - previous.position.x,
    next.position.y - previous.position.y,
    next.position.z - previous.position.z
  );
  // The track's maximum world-space speed is 40 units/s. A small allowance
  // absorbs frame timing and curve interpolation differences.
  const maxPositionDelta = (40 * elapsed) + 3.5;
  const laneChange = Math.abs(next.lane - previous.lane);
  const speedIncrease = next.speed - previous.speed;
  const speedDecrease = previous.speed - next.speed;
  // Sky Racers permits acceleration, braking and short boost-gate increases.
  const maxSpeedIncrease = (22 * elapsed) + 9.5;
  const maxSpeedDecrease = (30 * elapsed) + 0.5;
  const maxLaneChange = (7 * elapsed) + 0.2;

  return !(lapDelta < 0 || lapDelta > 1 || (lapDelta === 0 && wrappedProgress < -0.0001) ||
    travelled < 0 || travelled > maxTravel || positionDelta > maxPositionDelta ||
    laneChange > maxLaneChange || speedIncrease > maxSpeedIncrease ||
    speedDecrease > maxSpeedDecrease);
}
