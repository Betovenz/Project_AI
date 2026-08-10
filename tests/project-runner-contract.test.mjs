import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { buildProjectScenePrompts } from "../lib/pipeline/project-prompts.ts";

test("project scene image and video prompts are strictly separated", () => {
  const prompts = buildProjectScenePrompts({
    sceneNumber: 2,
    sceneText: "A Thai doctor checks a patient in a bright clinic",
    career: "doctor",
    tone: "warm documentary",
    characterDescription: "Thai woman, short black hair, white medical coat",
  });
  assert.match(prompts.imagePrompt, /single cinematic storyboard still image/i);
  assert.match(prompts.imagePrompt, /vertical 9:16/i);
  assert.doesNotMatch(prompts.imagePrompt, /8[- ]second|audio|sound|dialogue|motion/i);
  assert.match(prompts.videoPrompt, /8-second vertical 9:16 video/i);
  assert.match(prompts.videoPrompt, /ambient audio/i);
  assert.match(prompts.videoPrompt, /natural native Thai \(th-TH\)/i);
  assert.match(prompts.videoPrompt, /lip movement synchronized to the Thai words/i);
  assert.match(prompts.videoPrompt, /same main character identity/i);
  for (const prompt of [prompts.imagePrompt, prompts.videoPrompt]) {
    assert.match(prompt, /single, authoritative identity source/i);
    assert.match(prompt, /face and physical appearance exactly/i);
    assert.match(prompt, /do not replace, redesign, beautify, age, de-age, blend, swap or reinterpret/i);
    assert.match(prompt, /only the requested pose, expression, camera angle, lighting and scene action may change/i);
  }
});

test("project video prompt uses the fixed duration selected by the model", () => {
  const prompts = buildProjectScenePrompts({
    sceneNumber: 1,
    sceneText: "A chef plates a finished dish",
    career: "chef",
    durationSeconds: 10,
  });
  assert.match(prompts.videoPrompt, /10-second vertical 9:16 video/i);
  assert.doesNotMatch(prompts.imagePrompt, /10[- ]second|audio|motion/i);
});

test("Dashboard runner uses direct Flow media calls and cannot reach removed UI automation", () => {
  const runner = fs.readFileSync(new URL("../bridge/project-runner.mjs", import.meta.url), "utf8");
  const extension = fs.readFileSync(new URL("../extension/src/background.js", import.meta.url), "utf8");
  assert.match(runner, /mediaType:\s*"image"/);
  assert.match(runner, /mediaType:\s*"video"/);
  assert.match(runner, /startImageMediaId:\s*image\.mediaId/);
  assert.match(runner, /clips\.length !== plan\.scenes\.length/);
  assert.doesNotMatch(`${runner}\n${extension}`, /flow\.ensureProject|flow\.generateImage|flow\.generateVideo|blueviral\.generate|setPrompt|clickGenerate|chooseMediaMode/);
});

test("Extension advertises harvestLabs and has MV3 scripting permission for captcha minting", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  const protocol = fs.readFileSync(new URL("../extension/src/lib/protocol.js", import.meta.url), "utf8");
  const extension = fs.readFileSync(new URL("../extension/src/background.js", import.meta.url), "utf8");
  const registry = fs.readFileSync(new URL("../bridge/extension-registry.mjs", import.meta.url), "utf8");
  const server = fs.readFileSync(new URL("../bridge/server.mjs", import.meta.url), "utf8");
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, "0.14.0");
  assert.ok(manifest.permissions.includes("scripting"));
  assert.match(protocol, /PROTOCOL_VERSION\s*=\s*4/);
  assert.match(protocol, /HARVEST_LABS:\s*"harvestLabs"/);
  assert.doesNotMatch(`${protocol}\n${extension}\n${server}`, /openProviderTab|OPEN_PROVIDER_TAB/);
  assert.match(registry, /EXPECTED_EXTENSION_VERSION\s*=\s*"0\.14\.0"/);
  assert.match(registry, /EXTENSION_PROTOCOL_VERSION\s*=\s*4/);
  assert.match(server, /v:\s*EXTENSION_PROTOCOL_VERSION/);
  assert.doesNotMatch(server, /v:\s*2\b/);
  const engine = fs.readFileSync(new URL("../bridge/flow-engine.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(engine, /extensionCommand\("harvestLabs"/);
  assert.match(engine, /context\.accountProvider/);
  assert.match(engine, /extensionCommand\("ensureFlowTab"/);
  assert.match(engine, /extensionCommand\("mintCaptcha"/);
  assert.match(engine, /extensionCommand\("refreshCaptcha"/);
});

test("runtime bootstrap and terminal state are honest", () => {
  const runner = fs.readFileSync(new URL("../bridge/project-runner.mjs", import.meta.url), "utf8");
  const queue = fs.readFileSync(new URL("../lib/data/queue.ts", import.meta.url), "utf8");
  const execution = fs.readFileSync(new URL("../lib/data/execution.ts", import.meta.url), "utf8");
  assert.match(runner, /plan\.requiresSharedCharacter !== true/);
  assert.match(runner, /type:\s*"character\.completed"/);
  assert.match(queue, /sharedCharacterWorkflowVersion:\s*provider === "grok" \? null : 3/);
  assert.match(queue, /lockedCharacterPrompt/);
  assert.match(queue, /identitySeed/);
  assert.doesNotMatch(execution, /scene\.character\./);
  assert.match(queue, /resolveSceneTexts\(\{/);
  assert.match(execution, /status IN \('pending', 'processing'\)/);
  assert.match(execution, /Flow Project UUID must be separate from App Project ID/);
});

test("transient App event delivery cannot abort merge after scene videos are complete", () => {
  const runner = fs.readFileSync(new URL("../bridge/project-runner.mjs", import.meta.url), "utf8");
  assert.match(runner, /EVENT_RETRY_ATTEMPTS\s*=\s*3/);
  assert.match(runner, /isTransientAppEventFailure/);
  assert.match(runner, /await waitForAppEventRetry/);
  assert.match(runner, /context\.currentStep = "final\.merge"/);
  assert.match(runner, /await mergeSceneVideos/);
});

test("Retry can target one failed Queue without re-queueing unrelated work", () => {
  const queue = fs.readFileSync(new URL("../lib/data/queue.ts", import.meta.url), "utf8");
  const retryRoute = fs.readFileSync(new URL("../app/api/queue/retry/route.ts", import.meta.url), "utf8");
  assert.match(queue, /export async function retryQueueItems\(queueItemId\?: string\)/);
  assert.match(queue, /WHERE id=\? AND status IN \('failed','stopped'\)/);
  assert.match(retryRoute, /readOptionalJsonObject/);
  assert.match(retryRoute, /retryQueueItems\(typeof payload\.queueItemId/);
});

test("preflight uses the exact capability gate before Dashboard queue claim", () => {
  const server = fs.readFileSync(new URL("../bridge/server.mjs", import.meta.url), "utf8");
  const dashboard = fs.readFileSync(new URL("../app/dashboard-client.tsx", import.meta.url), "utf8");
  const preflightIndex = dashboard.indexOf('localBridgeFetch("/api/runner/preflight"');
  const claimIndex = dashboard.indexOf('api<{ queueItem: QueueItem }>("/api/queue/run"');
  assert.match(server, /requireExactExtension\(extensionCompatibility\(\)\)/);
  assert.match(server, /ensureRunnerSessionReady\(/);
  assert.match(server, /nextQueueVideoContract\(\)/);
  assert.match(server, /assertStoryboardVideoCompatibility\(video\)/);
  assert.match(server, /probe:\s*\(account\) => probeFlowSession\(account\)/);
  assert.match(server, /code:\s*error\?\.code \|\| "RUNNER_PREFLIGHT_FAILED"/);
  assert.match(server, /action:\s*error\?\.action \|\| "reconnect_flow"/);
  assert.ok(preflightIndex >= 0 && claimIndex > preflightIndex, "Dashboard must preflight before queue claim");
});

test("main runner pins one Extension installId across reconnects and media stages", () => {
  const server = fs.readFileSync(new URL("../bridge/server.mjs", import.meta.url), "utf8");
  assert.match(server, /const pinnedInstallId = pinnedAccount\.installId/);
  assert.match(server, /accountProvider: \(signal\) => selectRunnerFlowAccount\(pinnedInstallId, signal\)/);
  assert.match(server, /refreshAccount: \(\) => connectCurrentFlowAccount\(pinnedInstallId\)/);
  assert.match(server, /waitForExtension\(installId, \{ timeoutMs: EXTENSION_RECONNECT_GRACE_MS, signal \}\)/);
});

test("shared Character workflow creates one Character then sequential Storyboard and Video scenes", () => {
  const runner = fs.readFileSync(new URL("../bridge/project-runner.mjs", import.meta.url), "utf8");
  const queue = fs.readFileSync(new URL("../lib/data/queue.ts", import.meta.url), "utf8");
  const execution = fs.readFileSync(new URL("../lib/data/execution.ts", import.meta.url), "utf8");
  const characterIndex = runner.indexOf('type: "character.started"');
  const sceneLoopIndex = runner.indexOf("for (const scene of plan.scenes)", characterIndex);
  const storyboardIndex = runner.indexOf('type: "scene.image.started"', sceneLoopIndex);
  const videoIndex = runner.indexOf('type: "scene.video.started"', sceneLoopIndex);
  const completedVideoIndex = runner.indexOf('type: "scene.video.completed"', sceneLoopIndex);
  const nextIterationIndex = runner.indexOf("clips.push", sceneLoopIndex);
  assert.ok(characterIndex >= 0 && sceneLoopIndex > characterIndex && storyboardIndex > sceneLoopIndex
    && videoIndex > storyboardIndex && completedVideoIndex > videoIndex && nextIterationIndex > completedVideoIndex);
  assert.doesNotMatch(runner, /Promise\.all/);
  assert.doesNotMatch(runner, /scene\.\$\{scene\.sceneNumber\}-character|scene\.character\.started|scene\.character\.completed/);
  assert.equal((runner.match(/type:\s*"character\.started"/g) || []).length, 1);
  assert.equal((runner.match(/jobId:\s*`\$\{context\.queueItemId\}-character`/g) || []).length, 1);
  assert.match(runner, /referenceImageIds:\s*\[character\.mediaId\]/);
  assert.match(runner, /image\.referenceImageIds\?\.includes\(character\.mediaId\)/);
  assert.match(runner, /scene\.recovery\?\.characterMediaId === character\.mediaId/);
  assert.match(runner, /startImageMediaId:\s*image\.mediaId/);
  assert.doesNotMatch(runner, /startImageMediaId:\s*character\.mediaId/);
  assert.match(runner, /imageArtifactIds\.size !== plan\.scenes\.length \+ 1/);
  assert.match(queue, /resolveSceneTexts\(\{/);
  assert.match(execution, /characterGeneratedMediaId/);
  assert.match(execution, /characterOutputUrl/);
  assert.match(execution, /characterSeed/);
  assert.doesNotMatch(execution, /scene\.character\./);
});

test("future queue snapshots lock shared Character v3 while legacy snapshots fail before claim", () => {
  const queue = fs.readFileSync(new URL("../lib/data/queue.ts", import.meta.url), "utf8");
  assert.match(queue, /schemaVersion:\s*6/);
  assert.match(queue, /sharedCharacterWorkflowVersion:\s*provider === "grok" \? null : 3/);
  assert.match(queue, /grokWorkflowVersion:\s*provider === "grok" \? 1 : null/);
  assert.match(queue, /WORKFLOW_VERSION_UNSUPPORTED/);
  assert.match(queue, /requiresSharedCharacter:\s*item\.provider === "google-flow"/);
  assert.doesNotMatch(queue, /requiresCharacterPerScene:\s*true/);
});

test("future auto-character prompt resolves Thai locale once and checkpoints the exact prompt", () => {
  const queue = fs.readFileSync(new URL("../lib/data/queue.ts", import.meta.url), "utf8");
  const locale = fs.readFileSync(new URL("../lib/pipeline/character-locale.mjs", import.meta.url), "utf8");
  assert.match(queue, /resolveCharacterLocaleGuidance/);
  assert.match(queue, /storedRuntime\.lockedCharacterPrompt/);
  assert.match(queue, /lockedCharacterPrompt,/);
  assert.match(queue, /characterPrompt:\s*`\$\{lockedCharacterPrompt\}/);
  assert.match(locale, /Thai person in Thailand \(th-TH\)/);
  assert.match(locale, /authentic contemporary Thai\/Southeast Asian appearance/);
  assert.match(locale, /Caucasian\/European-looking or unrelated foreign-national/);
  assert.match(locale, /traditional costumes, flags, temples, readable Thai text, logos, or caricature/);
});

test("safe errors redact session material", async () => {
  const { cleanError } = await import("../bridge/flow-engine.mjs");
  const secret = "A".repeat(180);
  const output = cleanError(new Error(`access_token=${secret} cookieInject=${secret} captcha=${secret}`));
  assert.doesNotMatch(output, /A{40}/);
  assert.match(output, /redacted/);
});

test("finalize accepts playable actual durations and persists actual merge truth", () => {
  const runner = fs.readFileSync(new URL("../bridge/project-runner.mjs", import.meta.url), "utf8");
  const engine = fs.readFileSync(new URL("../bridge/flow-engine.mjs", import.meta.url), "utf8");
  const execution = fs.readFileSync(new URL("../lib/data/execution.ts", import.meta.url), "utf8");
  assert.doesNotMatch(runner, /Scene video durations do not match the selected model/);
  assert.match(runner, /actualClipDurations/);
  assert.match(runner, /actualAggregateDuration/);
  assert.match(runner, /plan\.runtime\?\.finalMerge/);
  assert.match(runner, /type:\s*"queue\.merge\.completed"/);
  assert.match(engine, /isPlayableDuration/);
  assert.doesNotMatch(engine, /Math\.abs\(actual\s*-\s*expected\).*throw/);
  assert.match(execution, /actualDurationSeconds/);
  assert.match(execution, /sceneVideoMediaIds/);
});

test("TikTok Web publishing pins an account, keeps baskets disabled, and supports disclosure plus live logs", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  const protocol = fs.readFileSync(new URL("../extension/src/lib/protocol.js", import.meta.url), "utf8");
  const background = fs.readFileSync(new URL("../extension/src/background.js", import.meta.url), "utf8");
  const publisher = fs.readFileSync(new URL("../extension/src/content/tiktok-publisher.js", import.meta.url), "utf8");
  const server = fs.readFileSync(new URL("../bridge/server.mjs", import.meta.url), "utf8");
  const tiktokScripts = manifest.content_scripts.filter((row) => row.matches.some((match) => match.includes("tiktok.com")));
  assert.equal(manifest.version, "0.14.0");
  assert.ok(tiktokScripts.some((row) => row.js.includes("src/content/tiktok-publisher.js")));
  assert.match(protocol, /PUBLISH_TIKTOK:\s*"publishTikTok"/);
  assert.match(protocol, /SCAN_TIKTOK_PROFILE:\s*"scanTikTokProfile"/);
  assert.match(background, /action === ACTION\.PUBLISH_TIKTOK/);
  assert.match(background, /action === ACTION\.SCAN_TIKTOK_PROFILE/);
  assert.match(server, /\/api\/tiktok\/post-web\/publish/);
  assert.match(server, /\/api\/tiktok\/accounts/);
  assert.match(server, /\/api\/tiktok\/post-web\/logs/);
  assert.match(server, /resolveExtension\(installId\)/);
  assert.match(server, /TikTok account mismatch/);
  assert.match(server, /basketDisabled:\s*true/);
  assert.match(server, /liveProviderLoginState\("tiktok"/);
  assert.match(server, /TikTok media must come from the active local Bridge/);
  assert.match(publisher, /finalize[\s\S]*\? input\.finalize[\s\S]*: "prepare"/);
  assert.match(publisher, /if \(finalize === "prepare"\)/);
  assert.match(publisher, /applyDisclosure/);
  assert.match(publisher, /Content disclosure/);
  assert.match(publisher, /button\[data-testid="post_video_button"\]/);
  assert.doesNotMatch(`${server}\n${background}\n${publisher}`, /attachProduct|productId|productCta/);
});

test("Grok Mode ports Imagine image-to-video through the locked Extension profile", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  const protocol = fs.readFileSync(new URL("../extension/src/lib/protocol.js", import.meta.url), "utf8");
  const background = fs.readFileSync(new URL("../extension/src/background.js", import.meta.url), "utf8");
  const generator = fs.readFileSync(new URL("../extension/src/content/grok-generator.js", import.meta.url), "utf8");
  const engine = fs.readFileSync(new URL("../bridge/grok-engine.mjs", import.meta.url), "utf8");
  const runner = fs.readFileSync(new URL("../bridge/project-runner.mjs", import.meta.url), "utf8");
  assert.ok(manifest.permissions.includes("webRequest"));
  assert.ok(manifest.content_scripts.some((row) => row.world === "MAIN" && row.js.includes("src/content/grok-api.js")));
  assert.match(protocol, /GENERATE_GROK:\s*"generateGrok"/);
  assert.match(background, /action === ACTION\.GENERATE_GROK/);
  assert.match(background, /x-statsig-id/i);
  assert.match(generator, /payload\.sourceImageDataUrl \? "external_image_video" : "image_video"/);
  assert.match(generator, /videoLength:\s*Number\(payload\.durationSeconds \|\| 10\)/);
  assert.match(engine, /assets\\\.grok\\\.com/);
  assert.match(engine, /grok_imagine_10s/);
  assert.match(runner, /runGrokPlan/);
  assert.match(runner, /GROK_IMAGE_TO_VIDEO/);
  assert.match(runner, /imageProvider === "google-flow"/);
  assert.match(runner, /generateFlowMedia/);
  assert.match(engine, /sourceImageDataUrl/);
});
