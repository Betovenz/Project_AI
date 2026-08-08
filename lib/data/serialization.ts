import type {
  Draft,
  QueueItem,
  Result,
  SavedInput,
  Scene,
} from "@/db/schema";
import { LEGACY_VIDEO_MODEL, resolveVideoConfig } from "@/lib/pipeline/video-models.js";
import { normalizeCinematicMood, normalizeSceneCount, resizeSceneInputs } from "./create-project-settings.mjs";

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function normalizeVideoFields(value: unknown, providerValue?: unknown) {
  const source = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const provider = providerValue === "grok" || source.provider === "grok" ? "grok" : "google-flow";
  if (provider === "grok") {
    return { ...source, videoModel: null, sceneDurationSec: null, durationSeconds: null };
  }
  const video = resolveVideoConfig({
    videoModel: source.videoModel,
    durationSeconds: source.sceneDurationSec ?? source.durationSeconds,
  }, { missingModel: LEGACY_VIDEO_MODEL });
  return { ...source, videoModel: video.videoModel, sceneDurationSec: video.durationSeconds, durationSeconds: video.durationSeconds };
}

export function serializeDraft(draft: Draft) {
  const { contentJson, ...fields } = draft;
  const video = normalizeVideoFields(parseJson(contentJson));
  const sceneInputs = Array.isArray(video.sceneInputs) ? video.sceneInputs.map((value) => String(value)) : [];
  const sceneCount = normalizeSceneCount(video.sceneCount, sceneInputs.length || 1);
  return {
    ...fields,
    content: {
      ...video,
      sceneCount,
      sceneInputs: resizeSceneInputs(sceneInputs, sceneCount).sceneInputs,
      cinematicMood: normalizeCinematicMood(video.cinematicMood),
      customMood: typeof video.customMood === "string" ? video.customMood : "",
    },
  };
}

export function serializeScene(scene: Scene) {
  const { characterIdsJson, ...fields } = scene;
  return { ...fields, characterIds: parseJson(characterIdsJson) };
}

export function serializeQueueItem(queueItem: QueueItem) {
  const { snapshotJson, ...fields } = queueItem;
  const parsed = parseJson(snapshotJson);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ...fields, snapshot: parsed };
  const snapshot = parsed as Record<string, unknown>;
  const project = normalizeVideoFields(snapshot.project, queueItem.provider);
  const settings = normalizeVideoFields({
    videoModel: snapshot.videoModel ?? project.videoModel,
    sceneDurationSec: snapshot.sceneDurationSec ?? project.sceneDurationSec,
  }, queueItem.provider);
  return { ...fields, snapshot: { ...snapshot, videoModel: settings.videoModel, sceneDurationSec: settings.sceneDurationSec, project } };
}

export function serializeResult(result: Result) {
  const { metadataJson, ...fields } = result;
  const parsed = parseJson(metadataJson);
  const metadata = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : parsed;
  return {
    ...fields,
    metadata: metadata && typeof metadata === "object" && metadata.videoModel === "abra_t2v_10s"
      ? { ...metadata, videoModel: "abra_r2v_10s", durationSeconds: 10 }
      : metadata,
  };
}

export function serializeSavedInput(savedInput: SavedInput) {
  const { valueJson, ...fields } = savedInput;
  return { ...fields, value: parseJson(valueJson) };
}
