import { getD1 } from "@/db";

export async function GET() {
  try {
    const database = await getD1()
      .prepare("SELECT 1 AS ok")
      .first<{ ok: number }>();

    if (database?.ok !== 1) {
      throw new Error("D1 health check failed");
    }

    const data = {
      service: "blue-viral",
      protocolVersion: 1,
      status: "ok",
      database: "ok",
      timestamp: new Date().toISOString(),
    };
    return Response.json({ ok: true, data, ...data });
  } catch {
    return Response.json(
      {
        ok: false,
        error: {
          code: "DATABASE_UNAVAILABLE",
          message: "The D1 database is unavailable",
        },
      },
      { status: 503 },
    );
  }
}
