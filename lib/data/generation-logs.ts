import { getD1 } from "@/db";
import { createId } from "./ids";

export const FRIENDLY_MESSAGE: Record<string, string> = {
  "character.started": "เริ่มสร้างตัวละคร",
  "character.accepted": "ระบบยอมรับตัวละครที่สร้างแล้ว",
  "character.completed": "สร้างตัวละครเสร็จแล้ว",
  "character.reference.started": "เริ่มประมวลผลภาพอ้างอิงตัวละคร",
  "character.reference.completed": "ประมวลผลภาพอ้างอิงตัวละครเสร็จแล้ว",
  "flow.project.created": "สร้างโปรเจกต์ใน Google Flow แล้ว",
  "scene.image.started": "เริ่มสร้างภาพสตอรี่บอร์ด",
  "scene.image.accepted": "ระบบยอมรับภาพสตอรี่บอร์ดแล้ว",
  "scene.image.completed": "สร้างภาพสตอรี่บอร์ดเสร็จแล้ว",
  "scene.video.started": "เริ่มสร้างวิดีโอฉาก",
  "scene.video.accepted": "ระบบยอมรับวิดีโอฉากแล้ว",
  "scene.video.completed": "สร้างวิดีโอฉากเสร็จแล้ว",
  "queue.finalizing": "กำลังรวมวิดีโอทุกฉากเข้าด้วยกัน",
  "queue.merge.completed": "รวมวิดีโอเสร็จแล้ว",
  "queue.completed": "โปรเจกต์เสร็จสมบูรณ์",
  "queue.failed": "เกิดข้อผิดพลาดระหว่างทำงาน",
  "queue.stopped": "หยุดการทำงานแล้ว",
};

type RecordGenerationLogInput = {
  type: string;
  queueItemId: string;
  projectId: string;
  sceneId?: string;
  metadata: Record<string, unknown>;
  error?: string;
  step?: string;
};

export async function recordGenerationLog(input: RecordGenerationLogInput) {
  const d1 = getD1();
  const level = input.type === "queue.failed" || input.type === "queue.stopped" ? "error" : "info";
  const message = level === "error" && input.error ? input.error : (FRIENDLY_MESSAGE[input.type] || input.type);
  await d1.prepare(
    `INSERT INTO generation_logs
      (id, project_id, queue_item_id, scene_id, event_type, level, step, message, error_message, detail_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    createId("log"), input.projectId, input.queueItemId, input.sceneId || null,
    input.type, level, input.step || null, message, level === "error" ? (input.error || null) : null,
    JSON.stringify(input.metadata || {}), new Date().toISOString(),
  ).run();
}

export async function listGenerationLogs({ limit = 200 }: { limit?: number } = {}) {
  const d1 = getD1();
  const rows = await d1.prepare(
    `SELECT g.id, g.project_id AS projectId, g.queue_item_id AS queueItemId, g.scene_id AS sceneId,
            g.event_type AS eventType, g.level, g.step, g.message, g.error_message AS errorMessage,
            g.detail_json AS detailJson, g.created_at AS createdAt,
            p.title AS projectTitle, q.provider
       FROM generation_logs g
       JOIN projects p ON p.id = g.project_id
       LEFT JOIN queue_items q ON q.id = g.queue_item_id
      ORDER BY g.created_at DESC
      LIMIT ?`,
  ).bind(Math.max(1, Math.min(500, limit))).all<Record<string, unknown>>();
  return rows.results.map((row: Record<string, unknown>) => {
    let detail: Record<string, unknown> = {};
    try { detail = JSON.parse(String(row.detailJson || "{}")); } catch { detail = {}; }
    const publicRow = { ...row };
    delete publicRow.detailJson;
    return { ...publicRow, detail };
  });
}
