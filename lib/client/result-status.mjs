function safeMessage(value) {
  return String(value || "")
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/\b(authorization|cookie|session)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/data:[^;\s]+;base64,[A-Za-z0-9+/=]+/gi, "[base64 redacted]")
    .replace(/\b[A-Za-z0-9+/]{128,}={0,2}\b/g, "[base64 redacted]")
    .replace(/https?:\/\/[^\s\"'?]+\?[^\s\"']+/gi, "[signed URL redacted]")
    .replace(/[?&](?:token|sig|signature|key|auth)=[^&\s]+/gi, "?[redacted]")
    .slice(0, 500);
}

export function friendlyResultError(value, queueStatus = "") {
  const message = safeMessage(value);
  if (/action is not allowed/i.test(message)) {
    return "ระบบเชื่อมต่อเครื่องมือสร้างวิดีโอไม่ได้ กรุณาตรวจสอบ Extension แล้ว Retry งาน";
  }
  if (/extension.*(?:not connected|offline)|not connected.*extension/i.test(message)) {
    return "Extension ยังไม่เชื่อมต่อ กรุณาเชื่อมต่อ Extension แล้ว Retry งาน";
  }
  if (queueStatus === "stopped" || /runner stopped|queue.*stopped/i.test(message)) {
    return "งานถูกหยุดก่อนสร้างผลลัพธ์เสร็จ";
  }
  return message || "การสร้างวิดีโอล้มเหลวก่อนมีผลลัพธ์ กรุณา Retry งานจาก Dashboard";
}

export function resultPresentation(result) {
  const status = String(result?.status || "unknown");
  const hasOutput = typeof result?.outputUrl === "string" && result.outputUrl.length > 0;
  if (status === "completed" && hasOutput) {
    return { tone: "completed", label: "พร้อมใช้งาน", detail: "วิดีโอสร้างเสร็จแล้ว", playable: true };
  }
  if (status === "failed" || status === "stopped") {
    return {
      tone: "failed",
      label: "สร้างไม่สำเร็จ",
      detail: friendlyResultError(result?.errorMessage, result?.queueStatus || status),
      playable: false,
    };
  }
  if (status === "pending" || status === "processing") {
    return { tone: "processing", label: "กำลังประมวลผล", detail: "รอผลลัพธ์จาก Queue Runner", playable: false };
  }
  return {
    tone: "unavailable",
    label: "ผลลัพธ์ไม่พร้อม",
    detail: status === "completed"
      ? "Backend ระบุว่างานเสร็จแล้วแต่ไม่พบไฟล์ผลลัพธ์"
      : "ไม่สามารถยืนยันสถานะผลลัพธ์จากข้อมูลที่บันทึกไว้ได้",
    playable: false,
  };
}
