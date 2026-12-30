export const ATMOSPHERE_PRESETS = Object.freeze(["day", "sunset", "night", "mist"]);

const finiteInRange = (value, minimum, maximum, fallback) => {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, number)) : fallback;
};

export function normalizeAtmosphere(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    preset: ATMOSPHERE_PRESETS.includes(source.preset) ? source.preset : "day",
    fog: typeof source.fog === "boolean" ? source.fog : true,
    sunIntensity: finiteInRange(source.sunIntensity, 0.1, 4, 3),
    sunAzimuth: finiteInRange(source.sunAzimuth, 0, 355, 315),
    sunElevation: finiteInRange(source.sunElevation, 10, 85, 55)
  };
}
