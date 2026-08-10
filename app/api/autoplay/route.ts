import { apiError, apiSuccess, readJsonObject } from "@/app/api/_shared/http";
import { DataError } from "@/lib/data/errors";
import { createProject } from "@/lib/data/projects";
import { enqueueProject } from "@/lib/data/queue";

const careers = ["นักดับเพลิง", "พยาบาล", "ครู", "ตำรวจ", "เชฟ", "ช่างยนต์", "นักบิน", "สัตวแพทย์"];
const storyTypes = ["ภารกิจช่วยชีวิต", "หนึ่งวันในที่ทำงาน", "เหตุการณ์ไม่คาดฝัน", "ภารกิจสร้างแรงบันดาลใจ"];
const tones = ["สมจริง เข้มข้น และให้กำลังใจ", "อบอุ่น มีความหวัง และเป็นธรรมชาติ", "ตื่นเต้น กระชับ และเห็นการตัดสินใจชัดเจน"];

function sample<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export async function POST(request: Request) {
  try {
    const payload = await readJsonObject(request);
    const provider = payload.provider === "grok" ? "grok" : payload.provider === "google-flow" ? "google-flow" : null;
    if (!provider) throw new DataError(400, "PROVIDER_OUT_OF_SCOPE", "Auto Play supports google-flow or grok");
    const career = sample(careers);
    const storyType = sample(storyTypes);
    const gender = Math.random() > 0.5 ? "female" : "male";
    const project = await createProject({
      title: `${storyType}: ${career}`,
      career,
      gender,
      storyType,
      tone: sample(tones),
      provider,
      sceneCount: 0,
      sceneInputs: [],
      summary: `Auto Play สร้างเรื่องราวอาชีพ${career}แบบ 1 ฉาก`,
    });
    const queueItem = await enqueueProject(project.id, provider);
    return apiSuccess({ project, queueItem }, 201);
  } catch (error) {
    return apiError(error);
  }
}
