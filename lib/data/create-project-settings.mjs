export const CINEMATIC_MOODS = [
  "ดราม่า",
  "ตลกอบอุ่น",
  "ขำขันเบาสมอง",
  "ซึ้งกินใจ",
  "สร้างแรงบันดาลใจ",
  "ระทึกขวัญ",
  "โรแมนติก",
  "อื่นๆ",
];

const MOOD_GUIDANCE = {
  "ดราม่า": "เน้นความขัดแย้ง น้ำหนักทางอารมณ์ และภาพที่จริงจัง",
  "ตลกอบอุ่น": "อารมณ์ขันเป็นมิตร บรรยากาศอบอุ่น และตัวละครเข้าถึงง่าย",
  "ขำขันเบาสมอง": "จังหวะกระชับ สนุก ผ่อนคลาย และสีหน้าท่าทางชัดเจน",
  "ซึ้งกินใจ": "เล่าอย่างอ่อนโยน เน้นสายสัมพันธ์ ความหวัง และช่วงเวลาที่น่าจดจำ",
  "สร้างแรงบันดาลใจ": "สร้างพลังใจ แสดงการฝ่าฟัน และจบด้วยความหวัง",
  "ระทึกขวัญ": "เพิ่มแรงกดดัน จังหวะเร่ง และบรรยากาศน่าติดตามโดยไม่ใช้ภาพรุนแรงเกินจำเป็น",
  "โรแมนติก": "อบอุ่น ละมุน เน้นความสัมพันธ์และช่วงเวลาที่จริงใจ",
  "อื่นๆ": "ยึดอารมณ์ที่ผู้ใช้ระบุเป็นหลัก",
};

export function normalizeSceneCount(value, fallback = 1) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric >= 1 && numeric <= 10
    ? numeric
    : Math.min(10, Math.max(1, Number(fallback) || 1));
}

export function resizeSceneInputs(inputs, requestedCount) {
  const current = Array.isArray(inputs) ? inputs.map((value) => String(value)) : [];
  const sceneCount = normalizeSceneCount(requestedCount);
  const removed = current.slice(sceneCount);
  return {
    sceneCount,
    requiresConfirmation: removed.some((value) => value.trim().length > 0),
    removedCount: removed.length,
    sceneInputs: current.slice(0, sceneCount).concat(Array(Math.max(0, sceneCount - current.length)).fill("")),
  };
}

export function normalizeCinematicMood(value) {
  return CINEMATIC_MOODS.includes(value) ? value : "ดราม่า";
}

export function buildCentralPromptPreview(storyRequirements, cinematicMood, customMood = "") {
  const requirements = typeof storyRequirements === "string" ? storyRequirements.trim() : "";
  const mood = normalizeCinematicMood(cinematicMood);
  const selectedMood = mood === "อื่นๆ" && String(customMood).trim()
    ? String(customMood).trim()
    : mood;
  return [
    requirements || "ยังไม่ได้ระบุข้อกำหนดเรื่องเพิ่มเติม",
    `อารมณ์ภาพยนตร์: ${selectedMood}`,
    `แนวทางภาพ: ${MOOD_GUIDANCE[mood]}`,
  ].join("\n");
}
