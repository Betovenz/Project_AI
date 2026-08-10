import {
  apiError,
  apiSuccess,
  readJsonObject,
} from "@/app/api/_shared/http";
import { requireNonEmpty } from "@/lib/data/errors";
import { enqueueProject, listQueueItems, removeQueueItem, reorderQueueItems } from "@/lib/data/queue";
import { DataError } from "@/lib/data/errors";

export async function GET() {
  try {
    return apiSuccess({ queueItems: await listQueueItems() });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const payload = await readJsonObject(request);
    const projectId = requireNonEmpty(payload.projectId, "projectId");
    const provider = payload.provider === "grok" ? "grok" : "google-flow";
    if (payload.provider !== undefined && !["google-flow", "grok"].includes(String(payload.provider))) {
      throw new DataError(400, "PROVIDER_OUT_OF_SCOPE", "Generation Queue supports google-flow or grok");
    }
    const queueItem = await enqueueProject(
      projectId,
      provider,
    );
    return apiSuccess({ queueItem }, 201);
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const payload = await readJsonObject(request);
    if (!Array.isArray(payload.orderedIds) || payload.orderedIds.some((id) => typeof id !== "string" || !id.trim())) {
      throw new DataError(400, "VALIDATION_ERROR", "orderedIds must be an array of queue item ids");
    }
    return apiSuccess({ queueItems: await reorderQueueItems(payload.orderedIds.map((id) => String(id).trim())) });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    if (!id?.trim()) throw new DataError(400, "VALIDATION_ERROR", "id is required");
    return apiSuccess({ queueItem: await removeQueueItem(id.trim()) });
  } catch (error) {
    return apiError(error);
  }
}
