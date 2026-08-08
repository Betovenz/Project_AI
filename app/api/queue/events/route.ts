import { apiError, apiSuccess, readJsonObject } from "@/app/api/_shared/http";
import { recordQueueEvent } from "@/lib/data/execution";

export async function POST(request: Request) {
  try { return apiSuccess({ event: await recordQueueEvent(await readJsonObject(request)) }); }
  catch (error) { return apiError(error); }
}
