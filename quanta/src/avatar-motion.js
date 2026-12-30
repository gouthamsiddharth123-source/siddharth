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
  "🧑‍🚀": Object.freeze({ strideRate: 1, swingScale: 1, idleRate: 1, idleScale: 1, jumpScale: 1 }),
  "🦊": Object.freeze({ strideRate: 1.12, swingScale: 0.92, idleRate: 1.2, idleScale: 0.8, jumpScale: 0.9 }),
  "🐉": Object.freeze({ strideRate: 0.88, swingScale: 1.2, idleRate: 0.72, idleScale: 1.25, jumpScale: 1.25 }),
  "🤖": Object.freeze({ strideRate: 0.82, swingScale: 0.78, idleRate: 0.55, idleScale: 0.45, jumpScale: 0.65 }),
  "🐼": Object.freeze({ strideRate: 0.9, swingScale: 1.08, idleRate: 0.8, idleScale: 1.2, jumpScale: 1.05 }),
  "🦄": Object.freeze({ strideRate: 1.04, swingScale: 0.9, idleRate: 1.3, idleScale: 0.85, jumpScale: 1.1 }),
  "🐺": Object.freeze({ strideRate: 1.16, swingScale: 1.08, idleRate: 1.15, idleScale: 1.05, jumpScale: 1.15 }),
  "🐸": Object.freeze({ strideRate: 0.96, swingScale: 1.14, idleRate: 1.45, idleScale: 1.15, jumpScale: 1.3 }),
  "🐱": Object.freeze({ strideRate: 1.1, swingScale: 0.86, idleRate: 1.35, idleScale: 0.72, jumpScale: 0.85 }),
  "🦈": Object.freeze({ strideRate: 1.08, swingScale: 1.12, idleRate: 0.9, idleScale: 1.15, jumpScale: 1.05 }),
  "🐙": Object.freeze({ strideRate: 0.78, swingScale: 0.72, idleRate: 0.65, idleScale: 0.55, jumpScale: 0.75 }),
  "🦖": Object.freeze({ strideRate: 0.86, swingScale: 1.22, idleRate: 0.7, idleScale: 1.3, jumpScale: 1.2 })
});

// Small, bounded locomotion differences make each selected avatar feel distinct.
export function getAvatarMotionStyle(avatar) {
  return AVATAR_MOTION_STYLES[avatar] || AVATAR_MOTION_STYLES["🧑‍🚀"];
}


// Per-avatar idle sway remains subtle and bounded to avoid distracting motion.
export function getAvatarIdlePose(phase, avatar) {
  const style = getAvatarMotionStyle(avatar);
  const safePhase = Number.isFinite(phase) ? phase : 0;
  return Math.sin(safePhase * 0.55 * style.idleRate) * 0.035 * style.idleScale;
}


// Avatar-specific airborne pose, with a gentle transition between rising and falling.
export function getAvatarAirPose(avatar, verticalVelocity = 0) {
  const style = getAvatarMotionStyle(avatar);
  const velocity = Number.isFinite(verticalVelocity) ? Math.max(-18, Math.min(18, verticalVelocity)) : 0;
  const lift = Math.max(0, velocity / 18);
  const drop = Math.max(0, -velocity / 18);
  const scale = style.jumpScale ?? 1;
  return {
    armPitch: (-0.48 - lift * 0.2 + drop * 0.08) * scale,
    legPitch: (0.12 + lift * 0.2 - drop * 0.18) * scale
  };
}


// Small looping accessory motion keeps tails and tentacles lively without physics.
export function getAvatarAccessoryMotionPose(phase, avatar) {
  const safePhase = Number.isFinite(phase) ? phase : 0;
  const style = getAvatarMotionStyle(avatar);
  const tailYaw = Math.sin(safePhase * 2.1 * style.idleRate) * 0.16 * style.idleScale;
  const tentacleSway = Math.sin(safePhase * 1.7 * style.idleRate) * 0.12 * style.idleScale;
  return { tailYaw, tentacleSway };
}
