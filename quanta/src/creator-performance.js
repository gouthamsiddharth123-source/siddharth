const TYPE_TRIANGLES = Object.freeze({
  box: 12, sphere: 672, cylinder: 96, cone: 48, torus: 672,
  spawn: 480, checkpoint: 672, star: 8, key: 480, door: 12,
  goal: 960, hazard: 96, terrain: 12
});

const RECOMMENDATIONS = Object.freeze([
  { metric: "objects", threshold: 80, message: "Large scene: consider splitting the world into smaller areas." },
  { metric: "objects", threshold: 45, message: "Many scene objects: reuse simple shapes where possible." },
  { metric: "triangles", threshold: 18000, message: "High estimated geometry: simplify repeated decorative objects." },
  { metric: "materials", threshold: 32, message: "Many distinct colours/materials: reuse a smaller palette." },
  { metric: "terrain", threshold: 60, message: "Large terrain layout: remove unused tiles and avoid excessive detail." }
]);

export function analyzeWorldPerformance(objects) {
  if (!Array.isArray(objects)) {
    return { objectCount: 0, terrainTiles: 0, estimatedTriangles: 0, typeCounts: {}, colorCount: 0, level: "unknown", recommendations: ["Add valid scene objects to analyse this world."] };
  }
  const typeCounts = {};
  const colors = new Set();
  let terrainTiles = 0;
  let estimatedTriangles = 0;
  for (const item of objects) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const type = typeof item.type === "string" ? item.type : "unknown";
    typeCounts[type] = (typeCounts[type] || 0) + 1;
    if (type === "terrain") terrainTiles += 1;
    estimatedTriangles += TYPE_TRIANGLES[type] || 24;
    if (typeof item.color === "string" && /^#[0-9a-f]{6}$/i.test(item.color)) colors.add(item.color.toLowerCase());
  }
  const objectCount = Object.values(typeCounts).reduce((sum, count) => sum + count, 0);
  const metrics = { objects: objectCount, triangles: estimatedTriangles, materials: colors.size, terrain: terrainTiles };
  const recommendations = RECOMMENDATIONS
    .filter(rule => metrics[rule.metric] >= rule.threshold)
    .map(rule => rule.message);
  const level = objectCount >= 80 || estimatedTriangles >= 18000 ? "high"
    : objectCount >= 35 || estimatedTriangles >= 8000 ? "medium" : "low";
  if (!recommendations.length) recommendations.push("Scene complexity looks modest. Test on your target devices before publishing.");
  return { objectCount, terrainTiles, estimatedTriangles, typeCounts, colorCount: colors.size, level, recommendations };
}
