export const VIDEO_MODELS = Object.freeze({
  ABRA_10S: "abra_r2v_10s",
  VEO_8S: "veo_3_1_r2v_lite",
});

export const LEGACY_VIDEO_MODEL_ALIASES = Object.freeze({
  abra_t2v_10s: VIDEO_MODELS.ABRA_10S,
});

export const NEW_PROJECT_VIDEO_MODEL = VIDEO_MODELS.ABRA_10S;
export const LEGACY_VIDEO_MODEL = VIDEO_MODELS.VEO_8S;
export const VIDEO_MODEL_DURATIONS = Object.freeze({
  [VIDEO_MODELS.ABRA_10S]: 10,
  [VIDEO_MODELS.VEO_8S]: 8,
});

export class VideoModelContractError extends Error {
  constructor(code, message, action = "select_video_model") {
    super(message);
    this.name = "VideoModelContractError";
    this.code = code;
    this.status = 400;
    this.action = action;
  }
}

export function normalizeVideoModelKey(value) {
  const rawModel = typeof value === "string" ? value.trim() : "";
  return LEGACY_VIDEO_MODEL_ALIASES[rawModel] || rawModel;
}

export function resolveVideoConfig(input = {}, { missingModel = LEGACY_VIDEO_MODEL } = {}) {
  const videoModel = normalizeVideoModelKey(input.videoModel) || normalizeVideoModelKey(missingModel);
  if (!Object.hasOwn(VIDEO_MODEL_DURATIONS, videoModel)) {
    throw new VideoModelContractError(
      "VIDEO_MODEL_INVALID",
      "videoModel must be abra_r2v_10s or veo_3_1_r2v_lite",
    );
  }
  const durationSeconds = VIDEO_MODEL_DURATIONS[videoModel];
  const rawDuration = input.durationSeconds ?? input.sceneDurationSec;
  if (rawDuration !== undefined && rawDuration !== null && rawDuration !== "") {
    const requested = Number(rawDuration);
    if (!Number.isInteger(requested) || requested !== durationSeconds) {
      throw new VideoModelContractError(
        "VIDEO_MODEL_DURATION_MISMATCH",
        `${videoModel} requires durationSeconds=${durationSeconds}`,
      );
    }
  }
  return { videoModel, durationSeconds };
}

export function assertStoryboardVideoCompatibility(config) {
  return resolveVideoConfig(config);
}
