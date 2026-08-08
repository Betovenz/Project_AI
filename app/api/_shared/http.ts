import { DataError } from "@/lib/data/errors";

export async function readJsonObject(request: Request) {
  let value: unknown;

  try {
    value = await request.json();
  } catch {
    throw new DataError(400, "INVALID_JSON", "Request body must be valid JSON");
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DataError(400, "INVALID_BODY", "Request body must be a JSON object");
  }

  return value as Record<string, unknown>;
}

export async function readOptionalJsonObject(request: Request) {
  const body = await request.text();
  if (!body.trim()) {
    return {};
  }

  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    throw new DataError(400, "INVALID_JSON", "Request body must be valid JSON");
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DataError(400, "INVALID_BODY", "Request body must be a JSON object");
  }

  return value as Record<string, unknown>;
}

export function apiSuccess(data: unknown, status = 200) {
  return Response.json({ ok: true, data }, { status });
}

export function apiError(error: unknown) {
  if (error instanceof DataError) {
    return Response.json(
      { ok: false, error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  }

  const message = error instanceof Error ? error.message : "";
  if (message.includes("no such table") || message.includes("D1 binding `DB`")) {
    return Response.json(
      {
        ok: false,
        error: {
          code: "DATABASE_NOT_READY",
          message: "The D1 database is not ready for this API",
        },
      },
      { status: 503 },
    );
  }

  return Response.json(
    {
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "The request could not be completed",
      },
    },
    { status: 500 },
  );
}
