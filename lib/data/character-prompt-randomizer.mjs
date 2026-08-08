import { THAI_CHARACTER_DEFAULT } from "../pipeline/character-locale.mjs";

const AGE_RANGES = [
  "18–24 ปี",
  "25–34 ปี",
  "35–44 ปี",
  "45–54 ปี",
  "55–64 ปี",
];

const FACE_SHAPES = [
  "ใบหน้ารูปไข่ โครงหน้าสมส่วน",
  "ใบหน้าทรงเหลี่ยม กรามชัด",
  "ใบหน้าทรงกลม แก้มได้รูป",
  "ใบหน้าทรงหัวใจ คางเรียว",
  "ใบหน้ายาว โหนกแก้มชัด",
];

const SKIN_TONES = [
  "ผิวขาวอมชมพู",
  "ผิวขาวเหลือง",
  "ผิวสีน้ำผึ้ง",
  "ผิวแทนอบอุ่น",
  "ผิวสีน้ำตาลเข้ม",
];

const HAIR_BY_GENDER = {
  male: [
    "ผมสั้นรองทรงสีดำ",
    "ผมสั้นแสกข้างสีน้ำตาลเข้ม",
    "ผมหยักศกสั้นสีดำธรรมชาติ",
    "ผมสั้นเซ็ตเรียบสีดำ",
    "ผมสั้นไล่ระดับสีน้ำตาลเข้ม",
  ],
  female: [
    "ผมบ๊อบประบ่าสีดำ",
    "ผมยาวตรงสีน้ำตาลเข้ม",
    "ผมหยักศกยาวสีดำธรรมชาติ",
    "ผมประบ่าแสกข้างสีน้ำตาล",
    "ผมยาวรวบต่ำสีดำ",
  ],
};

const EXPRESSIONS = [
  "บุคลิกมั่นใจ สีหน้าสงบน่าเชื่อถือ",
  "บุคลิกเป็นมิตร สีหน้ายิ้มเล็กน้อยอย่างเป็นธรรมชาติ",
  "บุคลิกมุ่งมั่น สีหน้าจริงจังแต่เข้าถึงง่าย",
  "บุคลิกสุขุม สีหน้าอบอุ่นและมีสมาธิ",
  "บุคลิกกระตือรือร้น สายตามั่นใจ",
];

const LIGHTING_STYLES = [
  "แสงสตูดิโอนุ่มแบบ cinematic realism รายละเอียดผิวเป็นธรรมชาติ",
  "แสงธรรมชาติอุ่นจากด้านข้าง สไตล์ภาพถ่ายสมจริง",
  "แสง softbox สมดุล ฉากหลังสะอาด สไตล์ editorial portrait",
  "แสงขอบบางและแสงหลักนุ่ม สไตล์ cinematic portrait สมจริง",
  "แสงกลางวันกระจายนุ่ม โทนสีเป็นธรรมชาติ รายละเอียดคมชัด",
];

const CAREER_WARDROBES = [
  { pattern: /ดับเพลิง/, value: "ชุดปฏิบัติการดับเพลิงและอุปกรณ์นิรภัยที่สมจริง" },
  { pattern: /แพทย์|หมอ|พยาบาล|สาธารณสุข/, value: "ชุดวิชาชีพด้านการแพทย์ที่สะอาดและสมจริง" },
  { pattern: /เชฟ|ทำอาหาร|ร้านอาหาร/, value: "ชุดเชฟหรือชุดครัวมืออาชีพที่เหมาะกับงาน" },
  { pattern: /ครู|อาจารย์/, value: "เครื่องแต่งกายสุภาพสำหรับงานสอน" },
  { pattern: /วิศวกร|ช่าง|ก่อสร้าง/, value: "ชุดทำงานและอุปกรณ์นิรภัยตามสายงานวิศวกรรม" },
  { pattern: /เกษตร|ชาวนา|สวน/, value: "ชุดทำงานภาคสนามที่คล่องตัวและเหมาะกับงานเกษตร" },
  { pattern: /ตำรวจ|ทหาร|กู้ภัย/, value: "เครื่องแบบและอุปกรณ์ตามหน้าที่ที่สมจริง" },
  { pattern: /สำนักงาน|บัญชี|การเงิน|ธุรกิจ/, value: "ชุดทำงานสำนักงานแบบมืออาชีพ" },
  { pattern: /ศิลปิน|ออกแบบ|ดีไซน์|ช่างภาพ/, value: "ชุดทำงานสร้างสรรค์ที่คล่องตัวและมีเอกลักษณ์" },
];

function pick(items, random) {
  const sampled = Number(random());
  const normalized = Number.isFinite(sampled) ? Math.min(0.999999, Math.max(0, sampled)) : 0;
  return items[Math.floor(normalized * items.length)];
}

function wardrobeFor(career) {
  const normalizedCareer = typeof career === "string" ? career.trim() : "";
  return CAREER_WARDROBES.find(({ pattern }) => pattern.test(normalizedCareer))?.value
    || "เสื้อผ้าและอุปกรณ์วิชาชีพที่สอดคล้องกับอาชีพที่กรอกไว้";
}

/**
 * Initial appearance text for future, unsaved Characters. The form keeps this
 * synchronized with gender and career until the user edits it explicitly.
 * @param {{ gender: "male" | "female", career?: string }} input
 */
export function defaultCharacterAppearancePrompt(input) {
  const gender = input?.gender === "female" ? "ผู้หญิง" : "ผู้ชาย";
  const career = typeof input?.career === "string" ? input.career.trim() : "";
  const profession = career ? `อาชีพ${career}` : "อาชีพตามที่ผู้ใช้ระบุ";

  return [
    THAI_CHARACTER_DEFAULT,
    `ตัวละคร${gender}วัยผู้ใหญ่ อายุประมาณ 25–34 ปี ${profession}`,
    "ใบหน้าและบุคลิกเป็นธรรมชาติ เสื้อผ้าร่วมสมัยเหมาะกับอาชีพ",
    "ภาพ Portrait ครึ่งตัว ช่วงอกหรือเอวขึ้นไป อัตราส่วน 3:4",
  ].join(", ");
}

/**
 * Builds appearance-only text. It has no side effects and never calls an API.
 * @param {{ gender: "male" | "female", career?: string }} input
 * @param {() => number} [random]
 */
export function randomCharacterAppearancePrompt(input, random = Math.random) {
  const gender = input?.gender === "female" ? "female" : "male";
  const genderDescription = gender === "female" ? "ตัวละครผู้หญิงวัยผู้ใหญ่" : "ตัวละครผู้ชายวัยผู้ใหญ่";

  return [
    THAI_CHARACTER_DEFAULT,
    `${genderDescription} อายุช่วง ${pick(AGE_RANGES, random)}`,
    pick(FACE_SHAPES, random),
    pick(SKIN_TONES, random),
    pick(HAIR_BY_GENDER[gender], random),
    pick(EXPRESSIONS, random),
    wardrobeFor(input?.career),
    pick(LIGHTING_STYLES, random),
    "ภาพ Portrait ครึ่งตัว ช่วงอกหรือเอวขึ้นไป มองเห็นใบหน้าและรายละเอียดเครื่องแต่งกายชัดเจน",
    "องค์ประกอบแนวตั้งอัตราส่วน 3:4 ไม่ใช่ภาพเต็มตัว ไม่มีตัวอักษร โลโก้ หรือลายน้ำ",
  ].join(", ");
}
