import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { characters } from "@/db/schema";
import { DataError, requireNonEmpty } from "./errors";
import { createId } from "./ids";

export type CharacterGender = "male" | "female";
export type CharacterProvider = "google-flow" | "grok";

export interface CharacterLibraryInput {
  name: string;
  career: string;
  gender?: CharacterGender;
  voice?: string;
  provider?: CharacterProvider;
  prompt?: string;
  description?: string;
  referenceAssetUrl?: string | null;
  mediaId?: string | null;
  generateWithAi?: boolean;
}

type CharacterMetadata = {
  gender?: CharacterGender;
  provider?: CharacterProvider;
  description?: string;
  generateWithAi?: boolean;
  mediaId?: string;
};

function parseMetadata(value: string): CharacterMetadata {
  try {
    const parsed = JSON.parse(value) as CharacterMetadata;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return { description: value };
  }
}

function serializeCharacter(row: typeof characters.$inferSelect) {
  const metadata = parseMetadata(row.description);
  return {
    id: row.id,
    name: row.name,
    career: row.role,
    gender: metadata.gender === "female" ? "female" as const : "male" as const,
    voice: row.voiceNotes,
    provider: metadata.provider === "grok" ? "grok" as const : "google-flow" as const,
    generateWithAi: metadata.generateWithAi !== false,
    prompt: row.appearancePrompt,
    description: metadata.description || "",
    referenceAssetUrl: row.referenceAssetUrl,
    mediaId: metadata.mediaId || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function normalizeReferenceAsset(value: string | null | undefined) {
  if (!value) return null;
  if (value.length > 900_000) {
    throw new DataError(400, "IMAGE_TOO_LARGE", "Reference image is too large");
  }
  if (!value.startsWith("data:image/") && !value.startsWith("http://") && !value.startsWith("https://") && !value.startsWith("/")) {
    throw new DataError(400, "VALIDATION_ERROR", "referenceAssetUrl is invalid");
  }
  return value;
}

function normalized(input: CharacterLibraryInput) {
  const gender: CharacterGender = input.gender === "female" ? "female" : "male";
  const provider: CharacterProvider = input.provider === "grok" ? "grok" : "google-flow";
  const referenceAssetUrl = normalizeReferenceAsset(input.referenceAssetUrl);
  const mediaId =
    typeof input.mediaId === "string" && input.mediaId.trim()
      ? input.mediaId.trim().slice(0, 512)
      : undefined;
  return {
    name: requireNonEmpty(input.name, "name"),
    role: requireNonEmpty(input.career, "career"),
    description: JSON.stringify({
      gender,
      provider,
      generateWithAi: input.generateWithAi !== false,
      description: typeof input.description === "string" ? input.description.trim() : "",
      ...(mediaId ? { mediaId } : {}),
    }),
    appearancePrompt: typeof input.prompt === "string" ? input.prompt.trim() : "",
    voiceNotes: input.voice?.trim() || (gender === "female" ? "เสียงหญิง 01" : "เสียงชาย 01"),
    referenceAssetUrl,
  };
}

export async function listLibraryCharacters() {
  const rows = await getDb()
    .select()
    .from(characters)
    .where(isNull(characters.projectId))
    .orderBy(desc(characters.updatedAt), desc(characters.createdAt));
  return rows.map(serializeCharacter);
}

export async function getLibraryCharacter(id: string) {
  const [row] = await getDb()
    .select()
    .from(characters)
    .where(and(eq(characters.id, id), isNull(characters.projectId)));
  if (!row) throw new DataError(404, "CHARACTER_NOT_FOUND", "Character not found");
  return serializeCharacter(row);
}

export async function createLibraryCharacter(input: CharacterLibraryInput) {
  const now = new Date().toISOString();
  const [row] = await getDb().insert(characters).values({
    id: createId("chr"),
    projectId: null,
    ...normalized(input),
    createdAt: now,
    updatedAt: now,
  }).returning();
  return serializeCharacter(row);
}

export async function updateLibraryCharacter(id: string, input: CharacterLibraryInput) {
  const [row] = await getDb().update(characters).set({
    ...normalized(input),
    updatedAt: new Date().toISOString(),
  }).where(and(eq(characters.id, id), isNull(characters.projectId))).returning();
  if (!row) throw new DataError(404, "CHARACTER_NOT_FOUND", "Character not found");
  return serializeCharacter(row);
}

export async function deleteLibraryCharacter(id: string) {
  const [row] = await getDb().delete(characters)
    .where(and(eq(characters.id, id), isNull(characters.projectId)))
    .returning();
  if (!row) throw new DataError(404, "CHARACTER_NOT_FOUND", "Character not found");
  return serializeCharacter(row);
}
