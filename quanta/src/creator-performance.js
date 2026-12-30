const TYPE_TRIANGLES = Object.freeze({
  box: 12, sphere: 672, cylinder: 96, cone: 48, torus: 672,
  spawn: 480, checkpoint: 672, star: 8, key: 480, door: 12,
  goal: 960, hazard: 96, terrain: 12
});

const RECOMMENDATIONS = Object.freeze([
  { test: count => count >= 80, message: "Large scene: consider splitting the world into smaller areas." },
  { test: count => count >= 45, message: "Many scene objects: reuse simple shapes where possible." },
  { test: triangles => triangles >= 18000, message: "High estimated geometry: simplify repeated decorative objects." },
  { test: materials => materials >= 32, message: "Many distinct colours/materials: reuse a smaller palette." },
  { test: terrain => terrain >= 60, message: "Large terrain layout: remove unused tiles and avoid excessive detail." }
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
    if (!item || typeof item !== "object") continue;
    const type = typeof item.type === "string" ? item.type : "unknown";
    typeCounts[type] = (typeCounts[type] || 0) + 1;
    if (type === "terrain") terrainTiles += 1;
    estimatedTriangles += TYPE_TRIANGLES[type] || 24;
    if (typeof item.color === "string" && /^#[0-9a-f]{6}$/i.test(item.color)) colors.add(item.color.toLowerCase());
  }
  const objectCount = Object.values(typeCounts).reduce((sum, count) => sum + count, 0);
  const recommendations = RECOMMENDATIONS
    .filter(rule => rule.test === RECOMMENDATIONS[0].test ? rule.test(objectCount)
      : rule.test === RECOMMENDATIONS[1].test ? rule.test(objectCount)
      : rule.test === RECOMMENDATIONS[2].test ? rule.test(estimatedTriangles)
      : rule.test === RECOMMENDATIONS[3].test ? rule.test(colors.size)
      : rule.test(terrainTiles))
    .map(rule => rule.message);
  const level = objectCount >= 80 || estimatedTriangles >= 18000 ? "high"
    : objectCount >= 35 || estimatedTriangles >= 8000 ? "medium" : "low";
  if (!recommendations.length) recommendations.push("Scene complexity looks modest. Test on your target devices before publishing.");
  return { objectCount, terrainTiles, estimatedTriangles, typeCounts, colorCount: colors.size, level, recommendations };
}
