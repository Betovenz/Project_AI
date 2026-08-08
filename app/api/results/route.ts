import { apiError, apiSuccess } from "@/app/api/_shared/http";
import { deleteResult, listResults } from "@/lib/data/execution";
import { DataError } from "@/lib/data/errors";

export async function GET() {
  try {
    return apiSuccess({ results: await listResults() });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new DataError(400, "VALIDATION_ERROR", "id is required");
    return apiSuccess({ deleted: await deleteResult(id) });
  } catch (error) {
    return apiError(error);
  }
}
