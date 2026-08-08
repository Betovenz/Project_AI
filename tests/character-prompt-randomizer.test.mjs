import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { defaultCharacterAppearancePrompt, randomCharacterAppearancePrompt } from "../lib/data/character-prompt-randomizer.mjs";
import { resolveCharacterLocaleGuidance, THAI_CHARACTER_DEFAULT } from "../lib/pipeline/character-locale.mjs";

function sequence(values) {
  let index = 0;
  return () => values[index++ % values.length];
}

test("random appearance prompt strictly follows the selected gender", () => {
  const male = randomCharacterAppearancePrompt(
    { gender: "male", career: "นักดับเพลิง" },
    sequence([0, 0.2, 0.4, 0.6, 0.8]),
  );
  const female = randomCharacterAppearancePrompt(
    { gender: "female", career: "นักดับเพลิง" },
    sequence([0.8, 0.6, 0.4, 0.2, 0]),
  );

  assert.match(male, /ตัวละครผู้ชายวัยผู้ใหญ่/);
  assert.doesNotMatch(male, /ตัวละครผู้หญิง/);
  assert.match(female, /ตัวละครผู้หญิงวัยผู้ใหญ่/);
  assert.doesNotMatch(female, /ตัวละครผู้ชาย/);
  assert.match(male, /18–24|25–34|35–44|45–54|55–64/);
  assert.match(female, /18–24|25–34|35–44|45–54|55–64/);
  assert.match(male, /Portrait ครึ่งตัว/);
  assert.match(female, /อัตราส่วน 3:4/);
  assert.match(male, /ช่วงอกหรือเอวขึ้นไป/);
  assert.match(female, /ช่วงอกหรือเอวขึ้นไป/);
  assert.doesNotMatch(male, /Full character clearly visible|full[- ]body/i);
  assert.doesNotMatch(female, /Full character clearly visible|full[- ]body/i);
  assert.match(male, /ชุดปฏิบัติการดับเพลิง/);
  assert.match(male, /Thai person in Thailand \(th-TH\)/);
  assert.match(female, /adult Thai person/);
  assert.match(male, /Thai\/Southeast Asian appearance/);
  assert.match(female, /black or dark-brown hair/);
});

test("Thai is the default identity while explicit nationality or ethnicity overrides it", () => {
  const defaultGuidance = resolveCharacterLocaleGuidance({ userText: "teacher, European cinematic lighting, dramatic mood" });
  assert.equal(defaultGuidance, THAI_CHARACTER_DEFAULT);
  assert.match(defaultGuidance, /th-TH/);
  assert.match(defaultGuidance, /natural Thai skin tones/);
  assert.match(defaultGuidance, /Do not use stereotypes, traditional costumes, flags, temples/);

  const nationalityOverride = resolveCharacterLocaleGuidance({ nationality: "Japanese" });
  assert.match(nationalityOverride, /Explicit user nationality\/ethnicity override: nationality: Japanese/);
  assert.match(nationalityOverride, /do not apply a conflicting Thai appearance/);

  const ethnicityOverride = resolveCharacterLocaleGuidance({ userText: "ethnicity: Korean; adult female scientist" });
  assert.match(ethnicityOverride, /ethnicity: Korean/i);
  assert.notEqual(ethnicityOverride, THAI_CHARACTER_DEFAULT);
});

test("new Character defaults preserve selected gender and profession until explicit editing", () => {
  const male = defaultCharacterAppearancePrompt({ gender: "male", career: "นักบิน" });
  const female = defaultCharacterAppearancePrompt({ gender: "female", career: "แพทย์" });

  assert.match(male, /adult Thai person/);
  assert.match(male, /ตัวละครผู้ชายวัยผู้ใหญ่ อายุประมาณ 25–34 ปี อาชีพนักบิน/);
  assert.match(female, /ตัวละครผู้หญิงวัยผู้ใหญ่ อายุประมาณ 25–34 ปี อาชีพแพทย์/);
  assert.match(male, /Do not default to a Caucasian\/European-looking/);
  assert.match(female, /Do not use stereotypes, traditional costumes, flags, temples, readable Thai text/);
});

test("explicit repeated randomization can replace the Prompt with a new value", () => {
  const random = sequence([
    0, 0, 0, 0, 0,
    0.99, 0.99, 0.99, 0.99, 0.99,
  ]);
  const first = randomCharacterAppearancePrompt({ gender: "male", career: "วิศวกร" }, random);
  const second = randomCharacterAppearancePrompt({ gender: "male", career: "วิศวกร" }, random);

  assert.notEqual(first, second);
});

test("the randomizer is a local button helper and cannot auto-submit or call an API", async () => {
  const [client, helper] = await Promise.all([
    readFile(new URL("../app/characters/characters-client.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/data/character-prompt-randomizer.mjs", import.meta.url), "utf8"),
  ]);

  assert.match(client, /type="button"[\s\S]*className="randomize-character-prompt"/);
  assert.match(client, /onClick=\{\(\) => update\("prompt"/);
  assert.match(client, /prompt: defaultCharacterAppearancePrompt/);
  assert.match(client, /if \(editingId\) return next/);
  assert.match(client, /promptIsUnmodifiedDefault/);
  assert.doesNotMatch(helper, /\bfetch\s*\(|XMLHttpRequest|\/api\//);
  assert.doesNotMatch(helper, /submit|enqueue|queueJob/);
});
