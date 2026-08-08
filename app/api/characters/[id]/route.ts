import { apiError, apiSuccess, readJsonObject } from "@/app/api/_shared/http";
import {
  deleteLibraryCharacter,
  getLibraryCharacter,
  updateLibraryCharacter,
} from "@/lib/data/characters";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    return apiSuccess({ character: await getLibraryCharacter(id) });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const payload = await readJsonObject(request);
    const character = await updateLibraryCharacter(id, {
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
    return apiSuccess({ character });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    return apiSuccess({ deleted: true, character: await deleteLibraryCharacter(id) });
  } catch (error) {
    return apiError(error);
  }
}
