import { and, asc, eq, inArray, max } from "drizzle-orm";
import { getD1, getDb } from "@/db";
import {
  characters,
  drafts,
  projects,
  queueItems,
  scenes,
} from "@/db/schema";
import { DataError } from "./errors";
import { createId } from "./ids";
import { serializeQueueItem } from "./serialization";
import { buildProjectScenePrompts } from "@/lib/pipeline/project-prompts";
import { assertStoryboardVideoCompatibility, LEGACY_VIDEO_MODEL, resolveVideoConfig } from "@/lib/pipeline/video-models.js";
import { advanceStepRetry } from "@/lib/pipeline/retry-policy.mjs";
import { resolveCharacterLocaleGuidance } from "@/lib/pipeline/character-locale.mjs";
import { resolveSceneTexts } from "@/lib/pipeline/scene-plan.mjs";

export const QUEUE_PROVIDERS = ["google-flow", "grok"] as const;
export type QueueProvider = (typeof QUEUE_PROVIDERS)[number];

function deterministicIdentitySeed(value: string) {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.codePointAt(0) || 0;
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash >>> 0) % 1_000_000;
}

export async function listQueueItems() {
  const rows = await getDb()
    .select()
    .from(queueItems)
    .orderBy(asc(queueItems.position), asc(queueItems.enqueuedAt));

  return rows.map(serializeQueueItem);
}

export async function enqueueProject(
  projectId: string,
  provider: QueueProvider = "google-flow",
) {
  if (!QUEUE_PROVIDERS.includes(provider)) {
    throw new DataError(400, "PROVIDER_OUT_OF_SCOPE", "Generation Queue supports google-flow or grok");
  }
  const db = getDb();
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));

  if (!project) {
    throw new DataError(404, "PROJECT_NOT_FOUND", "Project not found");
  }

  const [activeItem] = await db
    .select({ id: queueItems.id })
    .from(queueItems)
    .where(and(eq(queueItems.projectId, projectId), eq(queueItems.status, "queued")))
    .limit(1);

  if (activeItem) {
    throw new DataError(
      409,
      "PROJECT_ALREADY_QUEUED",
      "Project already has an active queue item",
    );
  }

  const [draftRows, characterRows, sceneRows, positionRows] = await Promise.all([
    db.select().from(drafts).where(eq(drafts.projectId, projectId)).limit(1),
    db.select().from(characters).where(eq(characters.projectId, projectId)),
    db
      .select()
      .from(scenes)
      .where(eq(scenes.projectId, projectId))
      .orderBy(asc(scenes.sceneNumber)),
    db.select({ value: max(queueItems.position) }).from(queueItems),
  ]);

  const now = new Date().toISOString();
  let draftContent: Record<string, unknown> = {};
  try { draftContent = JSON.parse(draftRows[0]?.contentJson || "{}"); } catch { draftContent = {}; }
  const video = provider === "grok"
    ? { videoModel: "grok_imagine_10s", durationSeconds: 10 }
    : resolveVideoConfig({
        videoModel: project.videoModel ?? draftContent.videoModel,
        durationSeconds: project.sceneDurationSec ?? draftContent.sceneDurationSec ?? draftContent.durationSeconds,
      }, { missingModel: LEGACY_VIDEO_MODEL });
  const grokImageProvider = draftContent.grokImageProvider === "grok" ? "grok" : "google-flow";
  const snapshotSettings = { videoModel: video.videoModel, sceneDurationSec: video.durationSeconds };
  const sceneCount = Number.isInteger(Number(project.sceneCount))
    ? Math.min(10, Math.max(1, Number(project.sceneCount)))
    : Number.isInteger(Number(draftContent.sceneCount))
      ? Math.min(10, Math.max(1, Number(draftContent.sceneCount)))
      : Math.min(10, Math.max(1, Array.isArray(draftContent.sceneInputs) ? draftContent.sceneInputs.length : 1));
  const cinematicMood = typeof draftContent.cinematicMood === "string" ? draftContent.cinematicMood : project.cinematicMood || "ดราม่า";
  const customMood = typeof draftContent.customMood === "string" ? draftContent.customMood : project.customMood || "";
  const snapshot = {
    schemaVersion: 6,
    capturedAt: now,
    processingState: "queued",
    ...snapshotSettings,
    sceneCount,
    cinematicMood,
    customMood,
    project: { ...project, ...snapshotSettings, sceneCount, cinematicMood, customMood },
    draft: draftRows[0] ?? null,
    characters: characterRows,
    scenes: sceneRows,
    runtime: {
      ...video,
      videoContractVersion: provider === "grok" ? 2 : 1,
      sharedCharacterWorkflowVersion: provider === "grok" ? null : 3,
      grokWorkflowVersion: provider === "grok" ? 1 : null,
      grokImageProvider: provider === "grok" ? grokImageProvider : null,
    },
  };
  const [queueItem] = await db
    .insert(queueItems)
    .values({
      id: createId("que"),
      projectId,
      position: (positionRows[0]?.value ?? 0) + 1,
      provider,
      snapshotJson: JSON.stringify(snapshot),
      enqueuedAt: now,
      updatedAt: now,
    })
    .returning();

  await db
    .update(projects)
    .set({ status: "queued", updatedAt: now })
    .where(eq(projects.id, projectId));

  return serializeQueueItem(queueItem);
}

export async function claimNextQueueItem() {
  const d1 = getD1();
  const contract = await peekNextQueueRuntimeContract();
  if (contract.provider === "google-flow") {
    try {
      assertStoryboardVideoCompatibility(contract);
    } catch (error) {
      throw new DataError(409, error?.code || "VIDEO_MODEL_INVALID", error instanceof Error ? error.message : "Video model is not runnable");
    }
  }
  const now = new Date().toISOString();
  const claimed = await d1.prepare(
    `UPDATE queue_items
       SET status = 'processing', started_at = ?, stopped_at = NULL,
           completed_at = NULL, error_message = NULL, updated_at = ?
     WHERE id = (
       SELECT id FROM queue_items
       WHERE status = 'queued' AND provider IN ('google-flow','grok')
         AND NOT EXISTS (SELECT 1 FROM queue_items WHERE status = 'processing')
       ORDER BY position ASC, enqueued_at ASC LIMIT 1
     )
     RETURNING *`,
  ).bind(now, now).first<Record<string, unknown>>();
  if (!claimed) {
    const running = await d1.prepare("SELECT id FROM queue_items WHERE status = 'processing' LIMIT 1").first();
    throw new DataError(409, running ? "RUNNER_BUSY" : "QUEUE_EMPTY", running ? "A queue job is already processing" : "No queued job is available");
  }
  await d1.prepare("UPDATE projects SET status = 'processing', updated_at = ? WHERE id = ?")
    .bind(now, claimed.project_id).run();
  return serializeQueueItem({
    id: String(claimed.id), projectId: String(claimed.project_id), position: Number(claimed.position),
    provider: String(claimed.provider), status: String(claimed.status), snapshotJson: String(claimed.snapshot_json),
    errorMessage: claimed.error_message ? String(claimed.error_message) : null, enqueuedAt: String(claimed.enqueued_at),
    startedAt: claimed.started_at ? String(claimed.started_at) : null, stoppedAt: claimed.stopped_at ? String(claimed.stopped_at) : null,
    completedAt: claimed.completed_at ? String(claimed.completed_at) : null, updatedAt: String(claimed.updated_at),
  } as typeof queueItems.$inferSelect);
}

export async function prepareQueueRuntimePlan(queueItemId: string) {
  const d1 = getD1();
  const item = await d1.prepare(
    `SELECT q.id, q.project_id AS projectId, q.provider, q.status, q.snapshot_json AS snapshotJson,
            p.title, p.career, p.summary
       FROM queue_items q JOIN projects p ON p.id = q.project_id WHERE q.id = ? LIMIT 1`,
  ).bind(queueItemId).first<Record<string, unknown>>();
  if (!item) throw new DataError(404, "QUEUE_ITEM_NOT_FOUND", "Queue item not found");
  if (item.status !== "processing") throw new DataError(409, "QUEUE_ITEM_NOT_PROCESSING", "Queue item must be processing");
  if (item.provider !== "google-flow" && item.provider !== "grok") throw new DataError(409, "PROVIDER_OUT_OF_SCOPE", "Generation runner supports google-flow or grok");
  let snapshot: Record<string, unknown> = {};
  try { snapshot = JSON.parse(String(item.snapshotJson || "{}")); } catch { snapshot = {}; }
  const draft = (snapshot.draft as { contentJson?: string } | null) ?? null;
  let content: Record<string, unknown> = {};
  try { content = JSON.parse(String(draft?.contentJson || "{}")); } catch { content = {}; }
  const storedRuntime = snapshot.runtime && typeof snapshot.runtime === "object" ? snapshot.runtime as Record<string, unknown> : {};
  if (item.provider === "google-flow" && Number(storedRuntime.sharedCharacterWorkflowVersion) !== 3) {
    throw new DataError(409, "WORKFLOW_VERSION_UNSUPPORTED", "Queue snapshot must be recreated for the shared Character workflow");
  }
  if (item.provider === "grok" && Number(storedRuntime.grokWorkflowVersion) !== 1) {
    throw new DataError(409, "WORKFLOW_VERSION_UNSUPPORTED", "Queue snapshot must be recreated for Grok Image-to-Video workflow");
  }
  const video = item.provider === "grok"
    ? { videoModel: "grok_imagine_10s", durationSeconds: 10 }
    : resolveVideoConfig(storedRuntime.videoModel ? storedRuntime : content, { missingModel: LEGACY_VIDEO_MODEL });
  const grokImageProvider = item.provider === "grok"
    ? storedRuntime.grokImageProvider === "google-flow" || content.grokImageProvider === "google-flow" ? "google-flow" : "grok"
    : null;
  const snapshotProject = snapshot.project && typeof snapshot.project === "object"
    ? snapshot.project as Record<string, unknown>
    : {};
  const requestedSceneCountCandidate = [
    snapshot.sceneCount,
    snapshotProject.sceneCount,
    content.sceneCount,
    Array.isArray(content.sceneInputs) ? content.sceneInputs.length : null,
  ].map(Number).find(Number.isInteger) ?? 1;
  const requestedSceneCount = Math.min(10, Math.max(1, requestedSceneCountCandidate));
  const centralBrief = [
    String(content.tone || "").trim(),
    String(item.summary || "").trim(),
    String(content.storyType || "").trim(),
    String(item.career || "").trim(),
  ].filter(Boolean).join(" ") || "A day in this profession";
  const sceneTexts = resolveSceneTexts({
    sceneCount: requestedSceneCount,
    sceneInputs: content.sceneInputs,
    centralBrief,
  });
  const liveCharacters = await d1.prepare(
    "SELECT id, name, role, description, appearance_prompt AS appearancePrompt, reference_asset_url AS referenceAssetUrl FROM characters WHERE project_id = ? ORDER BY created_at, id",
  ).bind(item.projectId).all<Record<string, unknown>>();
  const snapshotCharacters = Array.isArray(snapshot.characters) ? snapshot.characters as Array<Record<string, unknown>> : [];
  const characters = liveCharacters.results.length ? liveCharacters.results : snapshotCharacters;
  const character = characters[0];
  const gender = String(content.gender || "adult").trim();
  const career = String(item.career || "professional").trim();
  const savedIdentity = [character?.description, character?.appearancePrompt].filter(Boolean).join(" ").trim();
  const localeGuidance = resolveCharacterLocaleGuidance({
    nationality: content.characterNationality || content.nationality,
    ethnicity: content.characterEthnicity || content.ethnicity,
    userText: [
      content.characterPrompt,
      content.appearancePrompt,
      item.summary,
      content.storyType,
      content.tone,
      ...sceneTexts,
      savedIdentity,
    ].filter(Boolean).join("\n"),
  });
  const ageRange = typeof content.ageRange === "string" && content.ageRange.trim() ? content.ageRange.trim() : "adult";
  const mood = [content.cinematicMood || snapshot.cinematicMood, content.customMood || snapshot.customMood, content.tone]
    .filter(Boolean).join("; ").trim();
  const lockedCharacterPrompt = typeof storedRuntime.lockedCharacterPrompt === "string" && storedRuntime.lockedCharacterPrompt.trim()
    ? storedRuntime.lockedCharacterPrompt.trim()
    : [
        `Create one locked-identity adult ${gender} ${career} professional as a photorealistic vertical 9:16 portrait.`,
        localeGuidance,
        `Preserve the selected gender (${gender}), age range (${ageRange}), profession (${career}), profession-appropriate wardrobe, and requested mood${mood ? ` (${mood})` : ""}.`,
        savedIdentity ? `Identity specification: ${savedIdentity}.` : "Keep facial structure, age, hair, skin tone and profession wardrobe stable across all scenes.",
        "Natural face, clear head, shoulders and upper body, profession-appropriate clothing and environment.",
        "No text, logo or watermark.",
      ].join(" ");
  const identitySeed = Number.isInteger(Number(storedRuntime.identitySeed))
    ? Number(storedRuntime.identitySeed)
    : deterministicIdentitySeed(`${queueItemId}:${item.projectId}:${gender}:${career}:${lockedCharacterPrompt}`);
  const characterDescription = lockedCharacterPrompt;
  const existing = await d1.prepare("SELECT id, scene_number AS sceneNumber FROM scenes WHERE project_id = ? ORDER BY scene_number")
    .bind(item.projectId).all<{ id: string; sceneNumber: number }>();
  const byNumber = new Map(existing.results.map((row) => [Number(row.sceneNumber), row.id]));
  const now = new Date().toISOString();
  const plan = sceneTexts.map((sceneText, index) => {
    const sceneNumber = index + 1;
    const id = byNumber.get(sceneNumber) || createId("scn");
    return {
      id, sceneNumber, sceneText,
      storyboardSeed: (identitySeed + 10_000 + sceneNumber) % 1_000_000,
      videoSeed: (identitySeed + 20_000 + sceneNumber) % 1_000_000,
      ...buildProjectScenePrompts({
        sceneNumber, sceneText, career: String(item.career || ""), tone: String(content.tone || ""), characterDescription,
        durationSeconds: video.durationSeconds,
      }),
    };
  });
  const statements = plan.map((scene) => d1.prepare(
    `INSERT INTO scenes (id, project_id, scene_number, title, narrative, visual_prompt, duration_seconds, character_ids_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)
     ON CONFLICT(project_id, scene_number) DO UPDATE SET title=excluded.title, narrative=excluded.narrative,
       visual_prompt=excluded.visual_prompt, duration_seconds=excluded.duration_seconds, character_ids_json=excluded.character_ids_json,
       status=CASE WHEN scenes.status='completed' THEN scenes.status ELSE 'queued' END, updated_at=excluded.updated_at`,
  ).bind(scene.id, item.projectId, scene.sceneNumber, `Scene ${scene.sceneNumber}`, scene.sceneText, scene.imagePrompt, video.durationSeconds,
    JSON.stringify([]), now, now));
  if (plan.length) await d1.batch(statements);
  await d1.prepare("DELETE FROM scenes WHERE project_id = ? AND scene_number > ?").bind(item.projectId, plan.length).run();
  const recovered = await d1.prepare("SELECT scene_id AS sceneId, status, output_url AS outputUrl, metadata_json AS metadataJson FROM results WHERE queue_item_id=? AND scene_id IS NOT NULL")
    .bind(queueItemId).all<{ sceneId: string; status: string; outputUrl: string | null; metadataJson: string }>();
  const recoveryByScene = new Map(recovered.results.map((row) => {
    let metadata: Record<string, unknown> = {};
    try { metadata = JSON.parse(row.metadataJson || "{}"); } catch { metadata = {}; }
    return [row.sceneId, { status: row.status, outputUrl: row.outputUrl, ...metadata }];
  }));
  const runtime = {
    ...storedRuntime,
    ...video,
    videoContractVersion: 1,
    sharedCharacterWorkflowVersion: item.provider === "grok" ? null : 3,
    grokWorkflowVersion: item.provider === "grok" ? 1 : null,
    grokImageProvider,
    lockedCharacterPrompt,
    identitySeed,
  };
  await d1.prepare("UPDATE queue_items SET snapshot_json=?, updated_at=? WHERE id=?")
    .bind(JSON.stringify({ ...snapshot, runtime }), now, queueItemId).run();
  return {
    queueItemId, projectId: String(item.projectId), provider: String(item.provider), title: String(item.title || "Blue Viral"),
    requiresSharedCharacter: item.provider === "google-flow",
    characterPrompt: `${lockedCharacterPrompt} Generate exactly one Character Image for reuse as the identity reference across every Storyboard scene.`,
    characterSeed: identitySeed,
    characterDescription,
    sceneInputs: sceneTexts, runtime,
    videoModel: video.videoModel, durationSeconds: video.durationSeconds, grokImageProvider,
    scenes: plan.map((scene) => ({ ...scene, recovery: recoveryByScene.get(scene.id) || null })),
  };
}

export async function peekNextQueueRuntimeContract() {
  const row = await getD1().prepare(
    "SELECT provider, snapshot_json AS snapshotJson FROM queue_items WHERE status='queued' AND provider IN ('google-flow','grok') ORDER BY position, enqueued_at LIMIT 1",
  ).first<{ provider: string; snapshotJson: string }>();
  if (!row) throw new DataError(409, "QUEUE_EMPTY", "No queued job is available");
  let snapshot: Record<string, unknown> = {};
  try { snapshot = JSON.parse(row.snapshotJson || "{}"); } catch { snapshot = {}; }
  const runtime = snapshot.runtime && typeof snapshot.runtime === "object" ? snapshot.runtime as Record<string, unknown> : {};
  const draft = snapshot.draft && typeof snapshot.draft === "object" ? snapshot.draft as Record<string, unknown> : {};
  let content: Record<string, unknown> = {};
  try { content = JSON.parse(String(draft.contentJson || "{}")); } catch { content = {}; }
  if (row.provider === "grok") {
    if (Number(runtime.grokWorkflowVersion) !== 1) throw new DataError(409, "WORKFLOW_VERSION_UNSUPPORTED", "Queue snapshot must be recreated for Grok Image-to-Video workflow");
    const grokImageProvider = runtime.grokImageProvider === "google-flow" || content.grokImageProvider === "google-flow" ? "google-flow" : "grok";
    return { provider: "grok", videoModel: "grok_imagine_10s", durationSeconds: 10, grokImageProvider };
  }
  if (Number(runtime.sharedCharacterWorkflowVersion) !== 3) {
    throw new DataError(409, "WORKFLOW_VERSION_UNSUPPORTED", "Queue snapshot must be recreated for the shared Character workflow");
  }
  try {
    return { provider: "google-flow", ...resolveVideoConfig(runtime.videoModel ? runtime : content, { missingModel: LEGACY_VIDEO_MODEL }) };
  } catch (error) {
    throw new DataError(400, error?.code || "VIDEO_MODEL_INVALID", error instanceof Error ? error.message : "Video model is invalid");
  }
}

export async function retryQueueItems(queueItemId?: string) {
  const d1 = getD1();
  const now = new Date().toISOString();
  const query = queueItemId
    ? d1.prepare("SELECT id, project_id AS projectId, snapshot_json AS snapshotJson, updated_at AS updatedAt FROM queue_items WHERE id=? AND status IN ('failed','stopped') AND provider IN ('google-flow','grok') ORDER BY position, enqueued_at").bind(queueItemId)
    : d1.prepare("SELECT id, project_id AS projectId, snapshot_json AS snapshotJson, updated_at AS updatedAt FROM queue_items WHERE status IN ('failed','stopped') AND provider IN ('google-flow','grok') ORDER BY position, enqueued_at");
  const rows = await query.all<{ id: string; projectId: string; snapshotJson: string; updatedAt: string }>();
  if (!rows.results.length) throw new DataError(409, "NO_RETRYABLE_JOBS", "No failed or stopped queue jobs are available");
  const eligible = rows.results.flatMap((row) => {
    let snapshot: Record<string, unknown> = {};
    try { snapshot = JSON.parse(row.snapshotJson || "{}"); } catch { snapshot = {}; }
    const runtime = snapshot.runtime && typeof snapshot.runtime === "object" ? snapshot.runtime as Record<string, unknown> : {};
    const step = String(runtime.lastFailedStep || "runner.unknown");
    const blocked = runtime.blockedRetrySteps && typeof runtime.blockedRetrySteps === "object" ? runtime.blockedRetrySteps as Record<string, unknown> : {};
    if (blocked[step]) return [];
    let nextRuntime: Record<string, unknown>;
    try { nextRuntime = advanceStepRetry(runtime, step, now); } catch { return []; }
    return [{ ...row, nextSnapshot: JSON.stringify({ ...snapshot, runtime: nextRuntime }) }];
  });
  if (!eligible.length) {
    const hasBlocked = rows.results.some((row) => {
      try {
        const snapshot = JSON.parse(row.snapshotJson || "{}");
        const runtime = snapshot.runtime || {};
        return Boolean(runtime.blockedRetrySteps?.[runtime.lastFailedStep]);
      } catch { return false; }
    });
    throw new DataError(409, hasBlocked ? "FLOW_RECONCILIATION_REQUIRED" : "RETRY_LIMIT_REACHED",
      hasBlocked ? "Flow accepted-state reconciliation is required before provider resubmit" : "Retry limit reached (3/3)");
  }
  const retryBatch = await d1.batch(eligible.flatMap((row) => [
    d1.prepare("UPDATE queue_items SET status='queued', error_message=NULL, started_at=NULL, stopped_at=NULL, completed_at=NULL, snapshot_json=?, updated_at=? WHERE id=? AND status IN ('failed','stopped') AND updated_at=?").bind(row.nextSnapshot, now, row.id, row.updatedAt),
    d1.prepare("UPDATE projects SET status='queued', updated_at=? WHERE id=?").bind(now, row.projectId),
    d1.prepare("UPDATE scenes SET status='queued', updated_at=? WHERE project_id=? AND status='failed'").bind(now, row.projectId),
    d1.prepare("UPDATE results SET status='pending', error_message=NULL, updated_at=? WHERE queue_item_id=? AND status='failed'").bind(now, row.id),
  ]));
  const committed = eligible.filter((_, index) => Number(retryBatch[index * 4]?.meta?.changes || 0) > 0);
  if (!committed.length) throw new DataError(409, "RETRY_ALREADY_CLAIMED", "Retry was already claimed by another runner");
  const retriedIds = new Set(committed.map((row) => row.id));
  return {
    queueItems: (await listQueueItems()).filter((item) => retriedIds.has(item.id)),
    retriedCount: committed.length,
  };
}

export async function reorderQueueItems(orderedIds: string[]) {
  if (orderedIds.length === 0 || new Set(orderedIds).size !== orderedIds.length) {
    throw new DataError(400, "VALIDATION_ERROR", "orderedIds must contain unique queue item ids");
  }
  const db = getDb();
  const rows = await db.select().from(queueItems).where(inArray(queueItems.id, orderedIds));
  if (rows.length !== orderedIds.length) {
    throw new DataError(404, "QUEUE_ITEM_NOT_FOUND", "One or more queue items were not found");
  }
  const now = new Date().toISOString();
  const d1 = getD1();
  await d1.batch(orderedIds.map((id, index) =>
    d1.prepare("UPDATE queue_items SET position = ?, updated_at = ? WHERE id = ?")
      .bind(index + 1, now, id),
  ));
  return listQueueItems();
}

export async function removeQueueItem(queueItemId: string) {
  const db = getDb();
  const [item] = await db.select().from(queueItems).where(eq(queueItems.id, queueItemId)).limit(1);
  if (!item) throw new DataError(404, "QUEUE_ITEM_NOT_FOUND", "Queue item not found");
  if (item.status === "processing") {
    throw new DataError(409, "QUEUE_ITEM_PROCESSING", "Stop the processing queue item before deleting it");
  }
  const now = new Date().toISOString();
  const [removed] = await db.delete(queueItems).where(eq(queueItems.id, queueItemId)).returning();
  await db.update(projects).set({ status: "draft", updatedAt: now }).where(eq(projects.id, item.projectId));
  await db.update(scenes).set({ status: "draft", updatedAt: now }).where(eq(scenes.projectId, item.projectId));
  return serializeQueueItem(removed);
}
