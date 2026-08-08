import { apiError, apiSuccess, readJsonObject } from "@/app/api/_shared/http";
import { createLibraryCharacter, listLibraryCharacters } from "@/lib/data/characters";

export async function GET() {
  try {
    return apiSuccess({ characters: await listLibraryCharacters() });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const payload = await readJsonObject(request);
    const character = await createLibraryCharacter({
      name: typeof payload.name === "string" ? payload.name : "",
      career: typeof payload.career === "string" ? payload.career : "",
      gender: payload.gender === "female" ? "female" : "male",
      voice: typeof payload.voice === "string" ? payload.voice : undefined,
      provider: payload.provider === "grok" ? "grok" : "google-flow",
      prompt: typeof payload.prompt === "string" ? payload.prompt : undefined,
      description: typeof payload.description === "string" ? payload.description : undefined,
      referenceAssetUrl: typeof payload.referenceAssetUrl === "string" ? payload.referenceAssetUrl : null,
      mediaId: typeof payload.mediaId === "string" ? payload.mediaId : null,
      generateWithAi: payload.generateWithAi !== false,
    });
    return apiSuccess({ character }, 201);
  } catch (error) {
    return apiError(error);
  }
}
