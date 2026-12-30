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


const AVATAR_MOTION_STYLES = Object.freeze({
  "🧑‍🚀": Object.freeze({ strideRate: 1, swingScale: 1 }),
  "🦊": Object.freeze({ strideRate: 1.12, swingScale: 0.92 }),
  "🐉": Object.freeze({ strideRate: 0.88, swingScale: 1.2 }),
  "🤖": Object.freeze({ strideRate: 0.82, swingScale: 0.78 }),
  "🐼": Object.freeze({ strideRate: 0.9, swingScale: 1.08 }),
  "🦄": Object.freeze({ strideRate: 1.04, swingScale: 0.9 }),
  "🐺": Object.freeze({ strideRate: 1.16, swingScale: 1.08 }),
  "🐸": Object.freeze({ strideRate: 0.96, swingScale: 1.14 }),
  "🐱": Object.freeze({ strideRate: 1.1, swingScale: 0.86 }),
  "🦈": Object.freeze({ strideRate: 1.08, swingScale: 1.12 }),
  "🐙": Object.freeze({ strideRate: 0.78, swingScale: 0.72 }),
  "🦖": Object.freeze({ strideRate: 0.86, swingScale: 1.22 })
});

// Small, bounded locomotion differences make each selected avatar feel distinct.
export function getAvatarMotionStyle(avatar) {
  return AVATAR_MOTION_STYLES[avatar] || AVATAR_MOTION_STYLES["🧑‍🚀"];
}
