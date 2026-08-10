import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { friendlyResultError, resultPresentation } from "../lib/client/result-status.mjs";
import { resolveDashboardVideoSummary } from "../lib/data/dashboard-video-summary.mjs";

const source = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("terminal backend truth never renders as processing", () => {
  const failed = resultPresentation({ status: "failed", queueStatus: "failed", errorMessage: "Action is not allowed" });
  assert.equal(failed.tone, "failed");
  assert.equal(failed.playable, false);
  assert.doesNotMatch(failed.label, /processing/i);
  assert.match(failed.detail, /Extension/);

  const stopped = resultPresentation({ status: "stopped", queueStatus: "stopped" });
  assert.equal(stopped.tone, "failed");
  assert.equal(stopped.playable, false);

  const missingOutput = resultPresentation({ status: "completed", outputUrl: null });
  assert.equal(missingOutput.tone, "unavailable");
  assert.equal(missingOutput.playable, false);
  assert.match(friendlyResultError("https://example.test/video?token=secret"), /redacted/);
  assert.doesNotMatch(friendlyResultError(`data:image/png;base64,${"A".repeat(200)}`), /A{100}/);
});

test("queue actions use persisted status and protected data operations", async () => {
  const [dashboard, queueData, retryRoute, execution] = await Promise.all([
    source("../app/dashboard-client.tsx"),
    source("../lib/data/queue.ts"),
    source("../app/api/queue/retry/route.ts"),
    source("../lib/data/execution.ts"),
  ]);
  assert.match(dashboard, /\/api\/runner\/stop/);
  assert.match(dashboard, /processingItem &&/);
  assert.match(dashboard, /retryableQueue\.length > 0/);
  assert.match(dashboard, /\/api\/queue\/retry/);
  assert.match(dashboard, /draggable=\{canReorder\}/);
  assert.match(dashboard, /aria-expanded=\{menuOpen === item\.id\}/);
  assert.match(dashboard, /method:\s*"PATCH"/);
  assert.match(dashboard, /method:\s*"DELETE"/);
  assert.match(queueData, /WHERE status IN \('failed',\s*'stopped'\)/);
  assert.match(queueData, /QUEUE_ITEM_PROCESSING/);
  assert.match(retryRoute, /retryQueueItems/);
  assert.match(execution, /LEFT JOIN queue_items/);
  assert.match(execution, /q\.status IN \('failed', 'stopped'\)/);
  assert.match(execution, /UPDATE results[\s\S]*status='failed'/);
});

test("Dashboard derives two scenes and twenty seconds from the canonical queue snapshot", () => {
  const project = {
    videoModel: "abra_r2v_10s",
    sceneDurationSec: 10,
    sceneCount: 1,
    scenes: [{ id: "stale-scene" }],
    draft: { content: { sceneCount: 1 } },
  };
  const item = {
    provider: "google-flow",
    snapshot: {
      videoModel: "abra_r2v_10s",
      sceneDurationSec: 10,
      sceneCount: 2,
      project: { videoModel: "abra_r2v_10s", sceneDurationSec: 10, sceneCount: 2 },
      scenes: [{ id: "scene-1" }],
    },
  };
  assert.deepEqual(resolveDashboardVideoSummary(item, project), {
    label: "Abra R2V 10s",
    durationSec: 10,
    sceneCount: 2,
    totalDurationSec: 20,
  });
});

test("Results API selects final gallery rows and client renders only the returned collection", async () => {
  const [execution, client] = await Promise.all([
    source("../lib/data/execution.ts"),
    source("../app/results/results-client.tsx"),
  ]);
  assert.match(execution, /selectTopLevelResults\(serialized\)/);
  assert.match(execution, /metadata\.actualDurationSeconds/);
  assert.match(client, /results\.map\(\(item\)/);
  assert.doesNotMatch(client, /sceneId\s*!==\s*null/);
});

test("operational navigation keeps placeholder routes inert and TikTok Web requires an explicit confirmed run", async () => {
  const [ui, operations, css, devices, web, webClient, adb, history, settings] = await Promise.all([
    source("../app/ui.tsx"),
    source("../app/operations-page.tsx"),
    source("../app/operations.css"),
    source("../app/device-manager/page.tsx"),
    source("../app/tiktok-web/page.tsx"),
    source("../app/tiktok-web/tiktok-web-client.tsx"),
    source("../app/tiktok-adb/page.tsx"),
    source("../app/history/page.tsx"),
    source("../app/settings/page.tsx"),
  ]);
  assert.doesNotMatch(ui, /href:\s*"#"|href="#"/);
  for (const route of ["device-manager", "tiktok-web", "tiktok-adb", "history", "settings"]) {
    assert.match(ui, new RegExp(`href: "\\/${route}"`));
  }
  assert.match(operations, /disabled aria-disabled="true"/);
  assert.match(css, /overflow-wrap:anywhere/);
  assert.match(css, /button:disabled/);
  assert.match(devices, /OperationsPage/);
  assert.match(history, /ไม่สร้างรายการสำเร็จจำลอง/);
  assert.match(settings, /ไม่มีการบันทึกค่าจำลอง/);
  assert.match(web, /TikTokWebClient/);
  assert.match(webClient, /window\.confirm\(prompt\)/);
  assert.match(webClient, /useState<PublishMode>\("prepare"\)/);
  assert.match(webClient, /localBridgeFetch\("\/api\/tiktok\/post-web\/publish"/);
  assert.match(webClient, /finalize:\s*job\.finalize/);
  assert.match(webClient, /\/api\/tiktok\/accounts/);
  assert.match(webClient, /account:\s*selectedAccount \? \{ \.\.\.selectedAccount \} : null/);
  assert.match(webClient, /pending\.some\(\(job\) => !job\.account\?\.installId\) && !selectedReady/);
  assert.match(webClient, /const runnable = pending\.map/);
  assert.doesNotMatch(webClient, /disabled=\{!selectedReady\}[^>]*><ListPlus/);
  assert.match(webClient, /basketDisabled:\s*true/);
  assert.match(webClient, /ให้ AI คิดให้/);
  assert.match(webClient, /Open Logs/);
  assert.match(webClient, /AI-generated content/);
  assert.match(webClient, /Branded content/);
  assert.match(webClient, /onClick=\{\(\) => addResult\(result, Date\.now\(\)\)\}/);
  assert.match(webClient, /enqueueClips\(uploaded, queuedAt\)/);
  assert.doesNotMatch(webClient, /เลือก Final ด้านบน หรืออัปโหลดไฟล์วิดีโอ/);
  assert.doesNotMatch(webClient, /function addToQueue/);
  assert.match(adb, /จะไม่โพสต์ TikTok จริง/);
  assert.doesNotMatch(adb, /fetch\(|method:\s*["']POST["']/);
});
