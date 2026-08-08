import { apiError, apiSuccess, readJsonObject } from "@/app/api/_shared/http";
import { getCreateProjectPreferences, setCreateProjectPreferences } from "@/lib/data/preferences";

export async function GET() {
  try {
    return apiSuccess({ preferences: await getCreateProjectPreferences() });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const payload = await readJsonObject(request);
    return apiSuccess({ preferences: await setCreateProjectPreferences(payload) });
  } catch (error) {
    return apiError(error);
  }
}
