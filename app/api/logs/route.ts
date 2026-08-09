import { apiError, apiSuccess } from "@/app/api/_shared/http";
import { listGenerationLogs } from "@/lib/data/generation-logs";

export async function GET() {
  try { return apiSuccess({ logs: await listGenerationLogs({ limit: 200 }) }); }
  catch (error) { return apiError(error); }
}
