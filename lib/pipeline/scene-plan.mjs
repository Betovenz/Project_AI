const MAX_SCENES = 10;

function normalizeSceneCount(value) {
  const numeric = Number(value);
  if (!Number.isInteger(numeric)) return 1;
  return Math.min(MAX_SCENES, Math.max(1, numeric));
}

/**
 * Keeps the selected scene count intact. Empty cards are resolved individually
 * from the central brief so they remain real Storyboard/Video stages.
 */
export function resolveSceneTexts({ sceneCount, sceneInputs, centralBrief }) {
  const count = normalizeSceneCount(sceneCount);
  const inputs = Array.isArray(sceneInputs)
    ? sceneInputs.map((value) => String(value ?? "").trim()).slice(0, count)
    : [];
  const brief = String(centralBrief || "").trim() || "A day in this profession";

  return Array.from({ length: count }, (_, index) => {
    const explicit = inputs[index];
    if (explicit) return explicit;
    const sceneNumber = index + 1;
    return `Original story beat for scene ${sceneNumber}, derived from the central brief: ${brief}. Make this scene distinct from the other scenes while preserving the same character, career, and cinematic mood.`;
  });
}
