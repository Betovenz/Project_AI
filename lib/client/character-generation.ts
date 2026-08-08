import { localBridgeFetch } from "./local-bridge";

export type CharacterGenerationProvider = "google-flow";

export type CharacterGenerationRequest = {
  prompt: string;
  provider: CharacterGenerationProvider;
  aspectRatio: "3:4";
  referenceImageDataUrl?: string;
};

export type CharacterGenerationResult = {
  jobId: string;
  status: "completed";
  provider: "google-flow";
  aspectRatio: "3:4";
  outputUrl: string;
  mediaId: string;
  width: number | null;
  height: number | null;
};

type CharacterGenerationEnvelope = {
  ok?: boolean;
  data?: Partial<CharacterGenerationResult>;
  error?: {
    code?: string;
    message?: string;
    stage?: string;
    retryable?: boolean;
  };
};

export type CharacterGenerationFetch = (
  path: string,
  init: RequestInit,
) => Promise<Response>;

export const CHARACTER_GENERATION_ENDPOINT = "/api/character/generate";

const CHARACTER_GENERATION_ERROR_MESSAGES: Record<string, string> = {
  VALIDATION_ERROR: "ข้อมูลสำหรับสร้างตัวละครไม่ครบ กรุณาตรวจสอบ Prompt แล้วลองใหม่",
  ORIGIN_NOT_ALLOWED: "หน้านี้ไม่ได้รับอนุญาตให้เชื่อมต่อ Local Bridge",
  EXTENSION_NOT_CONNECTED: "ยังไม่พบ Extension กรุณาเปิด Extension แล้วลอง Generate ใหม่",
  FLOW_ACCOUNT_UNAVAILABLE: "Flow ยังไม่ได้เชื่อมต่อ",
  FLOW_LOGIN_REQUIRED: "กรุณาเข้าสู่ระบบ Google Flow",
  FLOW_AUTH_EXPIRED: "การเชื่อมต่อ Flow หมดอายุ กรุณาเชื่อมต่อใหม่",
  FLOW_PROJECT_FAILED: "เปิดโปรเจกต์ Flow ไม่สำเร็จ กรุณาลองใหม่",
  FLOW_CAPTCHA_FAILED: "Extension สร้าง reCAPTCHA Token ไม่สำเร็จ กรุณาเปิดหน้า Flow แล้วลองใหม่",
  FLOW_REF_UPLOAD_FAILED: "อัปโหลดรูป Ref เข้า Flow ไม่สำเร็จ กรุณาลองใหม่",
  FLOW_GENERATION_REJECTED: "Flow ไม่รับคำขอสร้างตัวละคร กรุณาปรับ Prompt หรือรูป Ref แล้วลองใหม่",
  FLOW_RESULT_INVALID: "Flow ส่งผลลัพธ์ภาพที่ไม่สมบูรณ์กลับมา",
  FLOW_DOWNLOAD_FAILED: "ดาวน์โหลดภาพผลลัพธ์จาก Flow ไม่สำเร็จ กรุณาลองใหม่",
  GENERATION_IN_PROGRESS: "มีงานสร้างตัวละครกำลังทำงานอยู่ กรุณารอให้งานเดิมเสร็จก่อน",
};

const CHARACTER_GENERATION_STAGE_LABELS: Record<string, string> = {
  request: "รับคำขอ",
  validate: "ตรวจสอบข้อมูล",
  "flow.connection": "เชื่อมต่อ Flow",
  "extension.connect": "เชื่อมต่อ Extension",
  "project.create": "เตรียมโปรเจกต์ Flow",
  "captcha.mint": "สร้าง reCAPTCHA",
  "captcha.refresh": "สร้าง reCAPTCHA ใหม่",
  "reference.upload": "อัปโหลดรูป Ref",
  "image.generate": "สร้างภาพ",
  "image.result": "ตรวจผลลัพธ์ภาพ",
  "result.download": "ดาวน์โหลดผลลัพธ์",
};

export function characterGenerationStageLabel(stage?: string) {
  return stage ? CHARACTER_GENERATION_STAGE_LABELS[stage] : undefined;
}

export class CharacterGenerationError extends Error {
  constructor(
    message: string,
    readonly code = "CHARACTER_GENERATION_FAILED",
    readonly stage?: string,
    readonly retryable = true,
  ) {
    super(message);
    this.name = "CharacterGenerationError";
  }
}

export async function generateCharacterImage(
  request: CharacterGenerationRequest,
  options: {
    signal?: AbortSignal;
    fetcher?: CharacterGenerationFetch;
  } = {},
): Promise<CharacterGenerationResult> {
  const prompt = request.prompt.trim();
  if (!prompt) throw new Error("กรุณากรอก Prompt ก่อนสร้างตัวละคร");

  const fetcher = options.fetcher ?? localBridgeFetch;
  const response = await fetcher(CHARACTER_GENERATION_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      provider: request.provider,
      aspectRatio: "3:4",
      ...(request.referenceImageDataUrl
        ? { referenceImageDataUrl: request.referenceImageDataUrl }
        : {}),
    }),
    signal: options.signal,
  });

  let payload: CharacterGenerationEnvelope | null = null;
  try {
    payload = await response.json() as CharacterGenerationEnvelope;
  } catch {
    // The bridge owns user-safe server errors. A non-JSON reply is treated as unavailable.
  }

  const outputUrl = payload?.data?.outputUrl;
  if (!response.ok || !payload?.ok || typeof outputUrl !== "string" || !outputUrl) {
    const code = payload?.error?.code || "CHARACTER_GENERATION_FAILED";
    throw new CharacterGenerationError(
      CHARACTER_GENERATION_ERROR_MESSAGES[code]
      || payload?.error?.message
      || "สร้างภาพตัวละครไม่สำเร็จ กรุณาลองใหม่",
      code,
      payload?.error?.stage,
      payload?.error?.retryable !== false,
    );
  }

  return {
    jobId: String(payload.data?.jobId || ""),
    status: "completed",
    provider: "google-flow",
    aspectRatio: "3:4",
    outputUrl,
    mediaId: String(payload.data?.mediaId || ""),
    width: typeof payload.data?.width === "number" ? payload.data.width : null,
    height: typeof payload.data?.height === "number" ? payload.data.height : null,
  };
}
