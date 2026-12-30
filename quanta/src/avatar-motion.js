// Procedural avatar pose values for grounded locomotion and a restrained idle sway.
export function getAvatarMotionPose(phase, sprintBlend = 0, movementBlend = 1, airborne = false) {
  const safePhase = Number.isFinite(phase) ? phase : 0;
  const sprint = Number.isFinite(sprintBlend) ? Math.max(0, Math.min(1, sprintBlend)) : 0;
  const movement = Number.isFinite(movementBlend) ? Math.max(0, Math.min(1, movementBlend)) : 0;
  const wave = Math.sin(safePhase);
  const gait = movement * (airborne ? 0.35 : 1);
  return {
    armSwing: wave * (0.55 + sprint * 0.12) * gait,
    legSwing: wave * (0.48 + sprint * 0.14) * gait,
    idleArm: movement === 0 && !airborne ? Math.sin(safePhase * 0.55) * 0.035 : 0
  };
}


// Convert a short landing pulse into a bounded, symmetric character squash.
export function getAvatarLandingPose(impact = 0) {
  const strength = Number.isFinite(impact) ? Math.max(0, Math.min(1, impact)) : 0;
  const squash = strength * 0.22;
  const stretch = strength * 0.12;
  return {
    scaleX: 1 + stretch,
    scaleY: 1 - squash,
    scaleZ: 1 + stretch
  };
}
