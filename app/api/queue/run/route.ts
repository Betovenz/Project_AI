import { apiError, apiSuccess } from "@/app/api/_shared/http";
import { claimNextQueueItem } from "@/lib/data/queue";

export async function POST() {
  try { return apiSuccess({ queueItem: await claimNextQueueItem() }); }
  catch (error) { return apiError(error); }
}
