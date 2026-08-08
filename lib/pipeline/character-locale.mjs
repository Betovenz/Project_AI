export const THAI_CHARACTER_DEFAULT = [
  "Default locale and nationality: Thai person in Thailand (th-TH).",
  "Depict an adult Thai person with an authentic contemporary Thai/Southeast Asian appearance, natural realistic facial variation, and natural Thai skin tones.",
  "Use black or dark-brown hair unless an explicit user identity instruction says otherwise.",
  "Do not default to a Caucasian/European-looking or unrelated foreign-national character.",
  "Do not use stereotypes, traditional costumes, flags, temples, readable Thai text, logos, or caricature as nationality shortcuts.",
].join(" ");

const LABELED_IDENTITY = /(?:nationality|ethnicity|ethnic background|heritage|สัญชาติ|เชื้อชาติ|ชาติพันธุ์)\s*(?:is|=|:|คือ|เป็น)?\s*([^,.;\n]{2,80})/iu;
const NATIONAL_IDENTITY = /\b(?:Thai|Japanese|Korean|Chinese|Vietnamese|Filipino|Indonesian|Malaysian|Singaporean|Indian|Pakistani|Bangladeshi|Sri Lankan|Nepali|Myanmar|Burmese|Cambodian|Lao|American|Canadian|Mexican|Brazilian|British|English|Irish|Scottish|French|German|Italian|Spanish|Portuguese|Dutch|Polish|Russian|Ukrainian|Australian|New Zealand|African|European|Caucasian|Middle Eastern|Arab)\s+(?:adult\s+)?(?:person|character|man|woman|male|female)\b/iu;
const THAI_IDENTITY = /(?:คน|ชาว)(?:ไทย|ญี่ปุ่น|เกาหลี|จีน|เวียดนาม|ฟิลิปปินส์|อินโดนีเซีย|มาเลเซีย|อินเดีย|พม่า|เมียนมา|กัมพูชา|ลาว|อเมริกัน|อังกฤษ|ฝรั่งเศส|เยอรมัน|อิตาลี|สเปน|รัสเซีย|ยูเครน|ออสเตรเลีย|แอฟริกัน|ยุโรป|อาหรับ)/u;

function compact(value, limit = 160) {
  return typeof value === "string"
    ? value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").replace(/["“”]/g, "'").trim().slice(0, limit)
    : "";
}

export function findExplicitNationalityOrEthnicity(input = {}) {
  const nationality = compact(input.nationality, 80);
  const ethnicity = compact(input.ethnicity, 80);
  if (nationality || ethnicity) {
    return [nationality && `nationality: ${nationality}`, ethnicity && `ethnicity: ${ethnicity}`].filter(Boolean).join("; ");
  }
  const userText = compact(input.userText, 4_000);
  if (!userText) return "";
  return compact(userText.match(LABELED_IDENTITY)?.[0]
    || userText.match(NATIONAL_IDENTITY)?.[0]
    || userText.match(THAI_IDENTITY)?.[0], 160);
}

export function resolveCharacterLocaleGuidance(input = {}) {
  const explicit = findExplicitNationalityOrEthnicity(input);
  if (explicit) {
    return `Explicit user nationality/ethnicity override: ${explicit}. This instruction has higher priority than the Thai default; preserve it exactly and do not apply a conflicting Thai appearance.`;
  }
  return THAI_CHARACTER_DEFAULT;
}
