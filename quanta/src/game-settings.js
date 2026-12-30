export const DEFAULT_GAME_SETTINGS = Object.freeze({
  cameraSensitivity: 1,
  quality: "high",
  sound: true
});

export function normalizeGameSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_GAME_SETTINGS };
  }

  const rawSensitivity = value.cameraSensitivity;
  const hasSensitivity = typeof rawSensitivity === "number" ||
    (typeof rawSensitivity === "string" && rawSensitivity.trim() !== "");
  const sensitivity = hasSensitivity ? Number(rawSensitivity) : Number.NaN;
  return {
    cameraSensitivity: Number.isFinite(sensitivity)
      ? Math.max(0.5, Math.min(1.8, sensitivity))
      : DEFAULT_GAME_SETTINGS.cameraSensitivity,
    quality: value.quality === "performance" ? "performance" : "high",
    sound: typeof value.sound === "boolean" ? value.sound : DEFAULT_GAME_SETTINGS.sound
  };
}
