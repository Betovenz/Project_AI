import { apiError, apiSuccess } from "@/app/api/_shared/http";
import { peekNextQueueRuntimeContract } from "@/lib/data/queue";

export async function POST() {
  try {
    return apiSuccess({ contract: await peekNextQueueRuntimeContract() });
  } catch (error) {
    return apiError(error);
  }
}
