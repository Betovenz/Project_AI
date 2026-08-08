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
    if (payload.provider !== undefined && payload.provider !== "google-flow") {
      throw new DataError(400, "PROVIDER_OUT_OF_SCOPE", "Main generation Queue currently supports google-flow only");
    }
    const queueItem = await enqueueProject(
      projectId,
      "google-flow",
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
