export const ATMOSPHERE_PRESETS = Object.freeze(["day", "sunset", "night", "mist"]);

export function normalizeAtmosphere(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    preset: ATMOSPHERE_PRESETS.includes(source.preset) ? source.preset : "day",
    fog: typeof source.fog === "boolean" ? source.fog : true
  };
}
