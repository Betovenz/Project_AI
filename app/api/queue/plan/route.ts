import { apiError, apiSuccess, readJsonObject } from "@/app/api/_shared/http";
import { requireNonEmpty } from "@/lib/data/errors";
import { prepareQueueRuntimePlan } from "@/lib/data/queue";

export async function POST(request: Request) {
  try {
    const payload = await readJsonObject(request);
    return apiSuccess({ plan: await prepareQueueRuntimePlan(requireNonEmpty(payload.queueItemId, "queueItemId")) });
  } catch (error) { return apiError(error); }
}
