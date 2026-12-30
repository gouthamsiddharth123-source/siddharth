export function getDeviceRenderProfile({ deviceMemory, hardwareConcurrency, pixelRatio = 1 } = {}) {
  const memory = Number(deviceMemory);
  const cores = Number(hardwareConcurrency);
  const hasLowMemory = Number.isFinite(memory) && memory > 0 && memory <= 4;
  const hasFewCores = Number.isFinite(cores) && cores > 0 && cores <= 4;
  const hasHighCapacity = Number.isFinite(memory) && memory >= 8
    && Number.isFinite(cores) && cores >= 8;
  const tier = hasLowMemory || hasFewCores ? "low" : hasHighCapacity ? "high" : "standard";
  const ratio = Number.isFinite(Number(pixelRatio)) && Number(pixelRatio) > 0
    ? Number(pixelRatio) : 1;
  const maxPixelRatio = tier === "low" ? 1 : tier === "high" ? 1.75 : 1.5;
  return {
    tier,
    pixelRatio: Math.min(ratio, maxPixelRatio),
    antialias: tier !== "low",
    shadows: tier !== "low",
    shadowMapSize: tier === "low" ? 512 : tier === "high" ? 2048 : 1024
  };
}
