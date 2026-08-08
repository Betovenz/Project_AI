export const CHARACTER_GENERATION_PLACEHOLDER = "/assets/character-generation-pending.png";

export function dashboardCharacterPreview({ characterImageUrl, queueStatus, startedAt }) {
  const imageUrl = typeof characterImageUrl === "string" ? characterImageUrl.trim() : "";
  if (imageUrl) return { kind: "character", source: imageUrl };

  const hasStarted = Boolean(startedAt) || ["processing", "stopped", "failed", "completed"].includes(queueStatus);
  return hasStarted
    ? { kind: "pending", source: CHARACTER_GENERATION_PLACEHOLDER }
    : { kind: "fallback", source: null };
}
