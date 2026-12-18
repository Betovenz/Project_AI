import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { getD1, getDb } from "@/db";
import {
  characters,
  drafts,
  projects,
  results,
  savedInputs,
  scenes,
} from "@/db/schema";
import { DataError, requireNonEmpty } from "./errors";
import { createId } from "./ids";
import {
  serializeDraft,
  serializeResult,
  serializeSavedInput,
  serializeScene,
} from "./serialization";
import { NEW_PROJECT_VIDEO_MODEL, resolveVideoConfig } from "@/lib/pipeline/video-models.js";
import { normalizeCinematicMood, normalizeSceneCount, resizeSceneInputs } from "./create-project-settings.mjs";

function resolveProjectVideoConfig(input: Record<string, unknown>, options?: { missingModel?: string }) {
  try {
    return resolveVideoConfig(input, options);
  } catch (error) {
    const contract = error as { code?: string; message?: string };
    throw new DataError(400, contract.code || "VIDEO_MODEL_INVALID", contract.message || "Video model is invalid");
  }
}

function normalizeProjectVideoRecord(project: typeof projects.$inferSelect) {
  if (project.videoModel !== "abra_t2v_10s") return project;
  return { ...project, videoModel: "abra_r2v_10s", sceneDurationSec: 10 };
}

export const PROJECT_STATUSES = [
  "draft",
  "queued",
  "processing",
  "stopped",
  "completed",
  "failed",
] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export interface CreateProjectInput {
  title: string;
  career: string;
  summary?: string;
  gender?: "male" | "female";
  storyType?: string;
  tone?: string;
  provider?: "google-flow" | "grok";
  grokImageProvider?: "google-flow" | "grok";
  sceneCount?: number;
  sceneInputs?: string[];
  cinematicMood?: string;
  customMood?: string;
  characterId?: string;
  videoModel?: "abra_r2v_10s" | "abra_t2v_10s" | "veo_3_1_r2v_lite";
  durationSeconds?: 10 | 8;
  sceneDurationSec?: 10 | 8 | null;
}

export interface UpdateProjectInput {
  title?: string;
  career?: string;
  summary?: string;
  status?: ProjectStatus;
}

export async function listProjects(status?: ProjectStatus) {
  const db = getDb();
  if (status) {
    const rows = await db
      .select()
      .from(projects)
      .where(eq(projects.status, status))
      .orderBy(desc(projects.updatedAt), desc(projects.createdAt));
    return rows.map(normalizeProjectVideoRecord);
  }

  const rows = await db
    .select()
    .from(projects)
    .orderBy(desc(projects.updatedAt), desc(projects.createdAt));
  return rows.map(normalizeProjectVideoRecord);
}

export async function getProject(id: string) {
  const db = getDb();
  const [project] = await db.select().from(projects).where(eq(projects.id, id));

  if (!project) {
    throw new DataError(404, "PROJECT_NOT_FOUND", "Project not found");
  }

  const [draftRows, characterRows, sceneRows, resultRows, savedInputRows] =
    await Promise.all([
      db.select().from(drafts).where(eq(drafts.projectId, id)).limit(1),
      db
        .select()
        .from(characters)
        .where(eq(characters.projectId, id))
        .orderBy(asc(characters.createdAt), asc(characters.id)),
      db
        .select()
        .from(scenes)
        .where(eq(scenes.projectId, id))
        .orderBy(asc(scenes.sceneNumber)),
      db
        .select()
        .from(results)
        .where(eq(results.projectId, id))
        .orderBy(desc(results.createdAt)),
      db
        .select()
        .from(savedInputs)
        .where(eq(savedInputs.projectId, id))
        .orderBy(desc(savedInputs.updatedAt)),
    ]);

  return {
    ...normalizeProjectVideoRecord(project),
    draft: draftRows[0] ? serializeDraft(draftRows[0]) : null,
    characters: characterRows,
    scenes: sceneRows.map(serializeScene),
    results: resultRows.map(serializeResult),
    savedInputs: savedInputRows.map(serializeSavedInput),
  };
}

export async function createProject(input: CreateProjectInput) {
  const now = new Date().toISOString();
  const projectId = createId("prj");
  const title = requireNonEmpty(input.title, "title");
  const career = requireNonEmpty(input.career, "career");
  const summary = typeof input.summary === "string" ? input.summary.trim() : "";
  const provider = input.provider === "grok" ? "grok" : "google-flow";
  const resolvedVideo = provider === "google-flow"
    ? resolveProjectVideoConfig({ videoModel: input.videoModel, durationSeconds: input.sceneDurationSec ?? input.durationSeconds }, { missingModel: NEW_PROJECT_VIDEO_MODEL })
    : null;
  const video = resolvedVideo
    ? { videoModel: resolvedVideo.videoModel, sceneDurationSec: resolvedVideo.durationSeconds, durationSeconds: resolvedVideo.durationSeconds }
    : { videoModel: null, sceneDurationSec: null, durationSeconds: null };
  const sceneCount = normalizeSceneCount(input.sceneCount, 1);
  const sceneInputs = resizeSceneInputs(input.sceneInputs, sceneCount).sceneInputs;
  const cinematicMood = normalizeCinematicMood(input.cinematicMood);
  const customMood = typeof input.customMood === "string" ? input.customMood.trim().slice(0, 120) : "";
  const setup = {
    gender: input.gender === "female" ? "female" : "male",
    storyType: input.storyType?.trim() || "ภารกิจในหนึ่งวัน",
    tone: input.tone?.trim() || "สมจริง เข้มข้น และให้กำลังใจ",
    provider,
    grokImageProvider: input.grokImageProvider === "grok" ? "grok" : "google-flow",
    sceneCount,
    sceneInputs,
    cinematicMood,
    customMood,
    ...video,
  };

  const project = {
    id: projectId,
    title,
    career,
    summary,
    videoModel: video.videoModel,
    sceneDurationSec: video.sceneDurationSec,
    sceneCount,
    cinematicMood,
    customMood,
    status: "draft",
    createdAt: now,
    updatedAt: now,
  };
  const [selectedCharacter] = input.characterId
    ? await getDb().select().from(characters).where(and(
      eq(characters.id, input.characterId),
      isNull(characters.projectId),
    )).limit(1)
    : [];
  if (input.characterId && !selectedCharacter) {
    throw new DataError(404, "CHARACTER_NOT_FOUND", "Selected character not found");
  }
  const d1 = getD1();
  const statements = [
    d1
      .prepare(
        `INSERT INTO projects
          (id, title, career, summary, video_model, scene_duration_sec, scene_count, cinematic_mood, custom_mood, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        project.id,
        project.title,
        project.career,
        project.summary,
        project.videoModel,
        project.sceneDurationSec,
        project.sceneCount,
        project.cinematicMood,
        project.customMood,
        project.status,
        project.createdAt,
        project.updatedAt,
      ),
    d1
      .prepare(
        `INSERT INTO drafts
          (id, project_id, story_title, premise, content_json, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        createId("drf"),
        project.id,
        project.title,
        "",
        JSON.stringify(setup),
        1,
        now,
        now,
      ),
  ];
  if (selectedCharacter) {
    statements.push(
      d1.prepare(
        `INSERT INTO characters
          (id, project_id, name, role, description, appearance_prompt, voice_notes, reference_asset_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        createId("chr"),
        project.id,
        selectedCharacter.name,
        selectedCharacter.role,
        selectedCharacter.description,
        selectedCharacter.appearancePrompt,
        selectedCharacter.voiceNotes,
        selectedCharacter.referenceAssetUrl,
        now,
        now,
      ),
    );
  }
  await d1.batch(statements);

  return project;
}

export async function updateProject(id: string, input: UpdateProjectInput) {
  const values: UpdateProjectInput & { updatedAt: string } = {
    updatedAt: new Date().toISOString(),
  };

  if (input.title !== undefined) {
    values.title = requireNonEmpty(input.title, "title");
  }
  if (input.career !== undefined) {
    values.career = requireNonEmpty(input.career, "career");
  }
  if (input.summary !== undefined) {
    if (typeof input.summary !== "string") {
      throw new DataError(400, "VALIDATION_ERROR", "summary must be a string");
    }
    values.summary = input.summary.trim();
  }
  if (input.status !== undefined) {
    if (!PROJECT_STATUSES.includes(input.status)) {
      throw new DataError(400, "VALIDATION_ERROR", "status is invalid");
    }
    values.status = input.status;
  }

  if (Object.keys(values).length === 1) {
    throw new DataError(400, "VALIDATION_ERROR", "No supported fields supplied");
  }

  const [project] = await getDb()
    .update(projects)
    .set(values)
    .where(eq(projects.id, id))
    .returning();

  if (!project) {
    throw new DataError(404, "PROJECT_NOT_FOUND", "Project not found");
  }

  return project;
}

export async function updateProjectSetup(
  projectId: string,
  input: Partial<Pick<CreateProjectInput, "gender" | "storyType" | "tone" | "provider" | "grokImageProvider" | "sceneCount" | "sceneInputs" | "cinematicMood" | "customMood" | "videoModel" | "durationSeconds" | "sceneDurationSec">>,
) {
  const d1 = getD1();
  const draft = await d1
    .prepare("SELECT id, content_json AS contentJson FROM drafts WHERE project_id = ? LIMIT 1")
    .bind(projectId)
    .first<{ id: string; contentJson: string }>();
  if (!draft) throw new DataError(404, "DRAFT_NOT_FOUND", "Draft not found");

  let current: Record<string, unknown> = {};
  try { current = JSON.parse(draft.contentJson) as Record<string, unknown>; } catch { current = {}; }
  if (input.gender !== undefined) current.gender = input.gender === "female" ? "female" : "male";
  if (input.storyType !== undefined) current.storyType = requireNonEmpty(input.storyType, "storyType");
  if (input.tone !== undefined) current.tone = requireNonEmpty(input.tone, "tone");
  if (input.provider !== undefined) current.provider = input.provider === "grok" ? "grok" : "google-flow";
  if (input.grokImageProvider !== undefined) current.grokImageProvider = input.grokImageProvider === "grok" ? "grok" : "google-flow";
  const provider = current.provider === "grok" ? "grok" : "google-flow";
  const resolvedVideo = provider === "google-flow"
    ? resolveProjectVideoConfig({
      videoModel: input.videoModel !== undefined ? input.videoModel : current.videoModel,
      durationSeconds: input.sceneDurationSec ?? input.durationSeconds,
    })
    : null;
  current.videoModel = resolvedVideo?.videoModel ?? null;
  current.sceneDurationSec = resolvedVideo?.durationSeconds ?? null;
  current.durationSeconds = resolvedVideo?.durationSeconds ?? null;
  if (input.cinematicMood !== undefined) current.cinematicMood = normalizeCinematicMood(input.cinematicMood);
  else current.cinematicMood = normalizeCinematicMood(current.cinematicMood);
  if (input.customMood !== undefined) {
    if (typeof input.customMood !== "string") throw new DataError(400, "VALIDATION_ERROR", "customMood must be a string");
    current.customMood = input.customMood.trim().slice(0, 120);
  } else if (typeof current.customMood !== "string") current.customMood = "";
  if (input.sceneCount !== undefined) {
    if (!Number.isInteger(input.sceneCount) || input.sceneCount < 1 || input.sceneCount > 10) {
      throw new DataError(400, "VALIDATION_ERROR", "sceneCount must be an integer from 1 to 10");
    }
    current.sceneCount = input.sceneCount;
  }
  if (input.sceneInputs !== undefined) {
    if (!Array.isArray(input.sceneInputs) || input.sceneInputs.length < 1 || input.sceneInputs.length > 10 || input.sceneInputs.some((value) => typeof value !== "string")) {
      throw new DataError(400, "VALIDATION_ERROR", "sceneInputs must contain from 1 to 10 strings");
    }
    if (input.sceneCount !== undefined && input.sceneCount !== input.sceneInputs.length) {
      throw new DataError(400, "VALIDATION_ERROR", "sceneCount must match sceneInputs length");
    }
    current.sceneInputs = input.sceneInputs;
    current.sceneCount = input.sceneInputs.length;
  }
  current.sceneCount = normalizeSceneCount(current.sceneCount, 1);
  current.sceneInputs = resizeSceneInputs(current.sceneInputs, current.sceneCount).sceneInputs;
  const now = new Date().toISOString();
  await d1.batch([
    d1.prepare("UPDATE drafts SET content_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(current), now, draft.id),
    d1.prepare("UPDATE projects SET video_model = ?, scene_duration_sec = ?, scene_count = ?, cinematic_mood = ?, custom_mood = ?, updated_at = ? WHERE id = ?")
      .bind(current.videoModel, current.sceneDurationSec, current.sceneCount, current.cinematicMood, current.customMood, now, projectId),
  ]);
  return current;
}

export async function deleteProject(id: string) {
  const [project] = await getDb()
    .delete(projects)
    .where(eq(projects.id, id))
    .returning();

  if (!project) {
    throw new DataError(404, "PROJECT_NOT_FOUND", "Project not found");
  }

  return project;
}
