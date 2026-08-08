import { apiError, apiSuccess, readOptionalJsonObject } from "@/app/api/_shared/http";
import { DataError } from "@/lib/data/errors";
import { retryQueueItems } from "@/lib/data/queue";

export async function POST(request: Request) {
  try {
    const payload = await readOptionalJsonObject(request);
    if (payload.queueItemId !== undefined && (typeof payload.queueItemId !== "string" || !payload.queueItemId.trim())) {
      throw new DataError(400, "VALIDATION_ERROR", "queueItemId must be a non-empty string");
    }
    return apiSuccess(await retryQueueItems(typeof payload.queueItemId === "string" ? payload.queueItemId.trim() : undefined));
  } catch (error) {
    return apiError(error);
  }
}
