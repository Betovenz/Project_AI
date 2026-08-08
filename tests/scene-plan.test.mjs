import assert from "node:assert/strict";
import test from "node:test";
import { resolveSceneTexts } from "../lib/pipeline/scene-plan.mjs";

test("a blank second card remains Scene 2 and uses the central brief", () => {
  const scenes = resolveSceneTexts({
    sceneCount: 2,
    sceneInputs: ["นักวิทยาศาสตร์กำลังทดลองในห้องแล็บ", ""],
    centralBrief: "ดราม่า คิดถึงบ้าน ระหว่างภารกิจวิจัย",
  });

  assert.equal(scenes.length, 2);
  assert.equal(scenes[0], "นักวิทยาศาสตร์กำลังทดลองในห้องแล็บ");
  assert.match(scenes[1], /scene 2/i);
  assert.match(scenes[1], /ดราม่า คิดถึงบ้าน ระหว่างภารกิจวิจัย/);
});

test("two blank cards resolve to two distinct storyboard stages", () => {
  const scenes = resolveSceneTexts({ sceneCount: 2, sceneInputs: ["", ""], centralBrief: "ครูไทยเล่าเรื่องชีวิต" });
  assert.equal(scenes.length, 2);
  assert.match(scenes[0], /scene 1/i);
  assert.match(scenes[1], /scene 2/i);
  assert.notEqual(scenes[0], scenes[1]);
});
