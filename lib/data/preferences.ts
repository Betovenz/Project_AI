import { getD1 } from "@/db";
import { DataError } from "./errors";

const CREATE_PROJECT_PREFERENCE_KEY = "create_project";

export type CreateProjectPreferences = {
  defaultSceneCount: number;
};

function parsePreferences(value: unknown): CreateProjectPreferences {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = typeof value === "string" ? JSON.parse(value) as Record<string, unknown> : {};
  } catch {
    parsed = {};
  }
  const count = Number(parsed.defaultSceneCount);
  return {
    defaultSceneCount: Number.isInteger(count) && count >= 1 && count <= 10 ? count : 1,
  };
}

export async function getCreateProjectPreferences() {
  const row = await getD1().prepare(
    "SELECT value_json AS valueJson FROM app_preferences WHERE key = ? LIMIT 1",
  ).bind(CREATE_PROJECT_PREFERENCE_KEY).first<{ valueJson: string }>();
  return parsePreferences(row?.valueJson);
}

export async function setCreateProjectPreferences(input: Record<string, unknown>) {
  const count = Number(input.defaultSceneCount);
  if (!Number.isInteger(count) || count < 1 || count > 10) {
    throw new DataError(400, "VALIDATION_ERROR", "defaultSceneCount must be an integer from 1 to 10");
  }
  const preferences = { defaultSceneCount: count };
  await getD1().prepare(
    `INSERT INTO app_preferences (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).bind(CREATE_PROJECT_PREFERENCE_KEY, JSON.stringify(preferences), new Date().toISOString()).run();
  return preferences;
}
