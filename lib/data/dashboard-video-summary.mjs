const LEGACY_ABRA_MODEL = "abra_t2v_10s";
const ABRA_R2V_MODEL = "abra_r2v_10s";

function objectValue(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function sceneCountValue(...values) {
  for (const value of values) {
    const count = Number(value);
    if (Number.isInteger(count) && count >= 1 && count <= 10) return count;
  }
  return 1;
}

export function resolveDashboardVideoSummary(item, project) {
  const snapshot = objectValue(item?.snapshot);
  const snapshotProject = objectValue(snapshot.project);
  const projectValue = objectValue(project);
  const draft = objectValue(projectValue.draft);
  const draftContent = objectValue(draft.content);
  if (item?.provider === "grok" || draftContent.provider === "grok") {
    const sceneCount = sceneCountValue(
      snapshot.sceneCount,
      snapshotProject.sceneCount,
      projectValue.sceneCount,
      draftContent.sceneCount,
      Array.isArray(snapshot.scenes) ? snapshot.scenes.length : 0,
      Array.isArray(projectValue.scenes) ? projectValue.scenes.length : 0,
    );
    return { label: "Grok Imagine · Image → Video 10s", durationSec: 10, sceneCount, totalDurationSec: sceneCount * 10 };
  }

  const persistedModel = snapshot.videoModel
    || snapshotProject.videoModel
    || projectValue.videoModel
    || draftContent.videoModel
    || "veo_3_1_r2v_lite";
  const videoModel = persistedModel === LEGACY_ABRA_MODEL ? ABRA_R2V_MODEL : persistedModel;
  const durationSec = Number(
    snapshot.sceneDurationSec
    || snapshotProject.sceneDurationSec
    || projectValue.sceneDurationSec
    || draftContent.sceneDurationSec
    || (videoModel === ABRA_R2V_MODEL ? 10 : 8),
  );
  const sceneCount = sceneCountValue(
    snapshot.sceneCount,
    snapshotProject.sceneCount,
    projectValue.sceneCount,
    draftContent.sceneCount,
    Array.isArray(snapshot.scenes) ? snapshot.scenes.length : 0,
    Array.isArray(projectValue.scenes) ? projectValue.scenes.length : 0,
  );
  return {
    label: videoModel === ABRA_R2V_MODEL ? "Abra R2V 10s" : "Veo 3.1 I2V Lite 8s · Legacy",
    durationSec,
    sceneCount,
    totalDurationSec: sceneCount * durationSec,
  };
}
