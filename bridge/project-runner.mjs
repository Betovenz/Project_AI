import { createFlowProject, generateFlowMedia, mergeSceneVideos, validateVideoFile, cleanError } from "./flow-engine.mjs";
import fs from "node:fs";
import path from "node:path";
import { assertStoryboardVideoCompatibility, resolveVideoConfig } from "../lib/pipeline/video-models.js";
import { generateGrokMedia } from "./grok-engine.mjs";

const active = new Map();
const EVENT_RETRY_ATTEMPTS = 3;
const EVENT_RETRY_DELAY_MS = 1_000;

async function appApi(baseUrl, pathname, payload, signal) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  const envelope = await response.json().catch(() => null);
  if (!response.ok || envelope?.ok !== true) throw new Error(envelope?.error?.message || `App API ${pathname} failed (HTTP ${response.status})`);
  return envelope.data;
}

function waitForAppEventRetry(signal, milliseconds) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("Queue runner stopped"));
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("Queue runner stopped"));
    }, { once: true });
  });
}

function isTransientAppEventFailure(error) {
  const message = String(error?.message || error || "");
  return /fetch failed|network|timeout|timed out|HTTP 5\d\d/i.test(message);
}

async function event(context, payload) {
  let failure;
  for (let attempt = 1; attempt <= EVENT_RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await appApi(context.appBaseUrl, "/api/queue/events", { queueItemId: context.queueItemId, ...payload }, context.signal);
    } catch (error) {
      failure = error;
      if (!isTransientAppEventFailure(error) || attempt === EVENT_RETRY_ATTEMPTS) throw error;
      await waitForAppEventRetry(context.signal, EVENT_RETRY_DELAY_MS * attempt);
    }
  }
  throw failure;
}

async function runGrokPlan(context, plan) {
  if (plan.runtime?.grokWorkflowVersion !== 1) throw new Error("Grok Image-to-Video workflow contract is unavailable");
  if (!Array.isArray(plan.scenes) || plan.scenes.length === 0) throw new Error("Runtime plan did not contain a Grok scene");
  const imageProvider = plan.grokImageProvider === "google-flow" || plan.runtime?.grokImageProvider === "google-flow"
    ? "google-flow"
    : "grok";
  let flowProjectId = imageProvider === "google-flow"
    ? plan.scenes.map((scene) => scene.recovery?.flowProjectId).find(Boolean) || ""
    : "";
  const clips = [];
  for (const scene of plan.scenes) {
    if (context.signal.aborted) throw new Error("Queue runner stopped");
    const recoveredFile = localFileForUrl(scene.recovery?.outputUrl || "", context.mediaDir);
    let clip = scene.recovery?.videoMediaId && scene.recovery?.workflowId
      && scene.recovery?.videoModel === "grok_imagine_10s"
      && recoveredFile && fs.existsSync(recoveredFile)
      ? {
          mediaId: scene.recovery.videoMediaId,
          workflowId: scene.recovery.workflowId,
          localUrl: scene.recovery.outputUrl,
          localFile: recoveredFile,
          durationSeconds: validateVideoFile(recoveredFile, 10, `Recovered Grok Scene ${scene.sceneNumber}`),
          videoModel: "grok_imagine_10s",
          videoGenerationMode: "GROK_IMAGE_TO_VIDEO",
          referenceImageIds: [],
        }
      : null;
    if (!clip) {
      let sourceImage = null;
      if (imageProvider === "google-flow") {
        const recoveredImageFile = localFileForUrl(scene.recovery?.sourceImageUrl || "", context.mediaDir);
        if (scene.recovery?.imageMediaId && scene.recovery?.flowProjectId && recoveredImageFile && fs.existsSync(recoveredImageFile)) {
          sourceImage = {
            mediaId: scene.recovery.imageMediaId,
            projectId: scene.recovery.flowProjectId,
            localUrl: scene.recovery.sourceImageUrl,
            localFile: recoveredImageFile,
          };
          flowProjectId = sourceImage.projectId;
        } else if (scene.recovery?.imageMediaId) {
          throw new Error(`Accepted Google Flow Image Scene ${scene.sceneNumber} requires reconciliation; provider resubmit is blocked`);
        }
        if (!sourceImage) {
          if (!flowProjectId) {
            context.currentStep = "grok.flow-image-project";
            const created = await createFlowProject(context);
            flowProjectId = created.projectId;
          }
          context.currentStep = `scene.${scene.sceneNumber}.flow-image`;
          await event(context, { type: "scene.image.started", sceneId: scene.id });
          sourceImage = await generateFlowMedia({
            provider: "google-flow",
            mediaType: "image",
            prompt: scene.imagePrompt,
            projectId: flowProjectId,
            referenceImageIds: [],
            seed: scene.storyboardSeed,
            imageModel: "NARWHAL",
            onAccepted: (accepted) => event(context, {
              type: "scene.image.accepted",
              sceneId: scene.id,
              media: accepted,
            }),
            jobId: `${context.queueItemId}-scene-${scene.sceneNumber}-flow-image`,
          }, context);
          await event(context, {
            type: "scene.image.completed",
            sceneId: scene.id,
            media: { ...sourceImage, sourceImageUrl: sourceImage.localUrl },
          });
        }
      }
      context.currentStep = `scene.${scene.sceneNumber}.grok-image-video`;
      await event(context, { type: "scene.video.started", sceneId: scene.id });
      clip = await generateGrokMedia({
        imagePrompt: scene.imagePrompt,
        videoPrompt: scene.videoPrompt,
        sourceImageFile: sourceImage?.localFile || "",
        jobId: `${context.queueItemId}-scene-${scene.sceneNumber}-grok`,
      }, context);
      await event(context, {
        type: "scene.video.completed",
        sceneId: scene.id,
        media: {
          ...clip,
          videoMediaId: clip.mediaId,
          videoModel: "grok_imagine_10s",
          expectedDurationSeconds: 10,
          modelDurationSeconds: 10,
          actualDurationSeconds: clip.durationSeconds,
          durationSeconds: clip.durationSeconds,
          sourceImageUrl: sourceImage?.localUrl || "",
          startImageMediaId: sourceImage?.mediaId || clip.referenceImageIds?.[0] || "",
        },
      });
    }
    clips.push({ ...clip, sceneNumber: scene.sceneNumber });
  }
  const actualClipDurations = clips.map((clip, index) => validateVideoFile(clip.localFile, 10, `Grok Scene ${index + 1}`));
  const probedDuration = actualClipDurations.reduce((sum, value) => sum + value, 0);
  const sceneVideoMediaIds = clips.map((clip) => clip.mediaId);
  context.currentStep = "final.merge";
  await event(context, { type: "queue.finalizing", sceneCount: clips.length });
  const final = clips.length === 1
    ? { ...clips[0], expectedDurationSeconds: actualClipDurations[0] }
    : await mergeSceneVideos(clips, context.queueItemId, context.mediaDir, context.mediaBaseUrl, {
        videoModel: "grok_imagine_10s",
        sceneDurationSeconds: 10,
      });
  const actualDuration = validateVideoFile(final.localFile, probedDuration, "Final Grok video");
  await event(context, {
    type: "queue.completed",
    sceneCount: clips.length,
    durationSeconds: actualDuration,
    videoModel: "grok_imagine_10s",
    media: {
      localUrl: final.localUrl,
      videoModel: "grok_imagine_10s",
      durationSeconds: actualDuration,
      expectedDurationSeconds: probedDuration,
      actualDurationSeconds: actualDuration,
      modelDurationSeconds: clips.length * 10,
      sceneVideoMediaIds,
    },
  });
  context.result = {
    outputUrl: final.localUrl,
    sceneCount: clips.length,
    provider: "grok",
    grokImageProvider: imageProvider,
    videoModel: "grok_imagine_10s",
    durationSeconds: actualDuration,
    actualDurationSeconds: actualDuration,
  };
}

async function run(context) {
  try {
    const { plan } = await appApi(context.appBaseUrl, "/api/queue/plan", { queueItemId: context.queueItemId }, context.signal);
    if (plan.provider === "grok") {
      await runGrokPlan(context, plan);
      context.state = "completed";
      return;
    }
    const videoConfig = resolveVideoConfig(plan);
    assertStoryboardVideoCompatibility(videoConfig);
    if (videoConfig.videoModel !== "abra_r2v_10s" || videoConfig.durationSeconds !== 10) {
      throw new Error("Sequential project workflow requires abra_r2v_10s at 10 seconds per scene");
    }
    if (!Array.isArray(plan?.scenes) || plan.scenes.length === 0) throw new Error("Runtime plan did not contain a scene");
    if (plan.provider !== "google-flow") throw new Error("Dashboard direct Flow runner currently supports Google Flow only");
    if (plan.requiresSharedCharacter !== true || plan.runtime?.sharedCharacterWorkflowVersion !== 3) {
      throw new Error("Shared Character workflow contract is unavailable");
    }
    let flowProjectId = String(plan?.runtime?.flowProjectId || "");
    if (!flowProjectId) {
      context.currentStep = "flow.project.create";
      const created = await createFlowProject(context);
      flowProjectId = created.projectId;
      await event(context, { type: "flow.project.created", media: { projectId: flowProjectId } });
      plan.runtime = { ...(plan.runtime || {}), flowProjectId };
    }
    const clips = [];
    const imageArtifactIds = new Set();
    const videoArtifactIds = new Set();
    const characterSeed = Number(plan.characterSeed);
    if (!plan.characterPrompt || !Number.isInteger(characterSeed)) {
      throw new Error("Shared Character identity contract is invalid");
    }
    const characterRecovery = plan.runtime || {};
    let character = characterRecovery.characterGeneratedMediaId && characterRecovery.characterOutputUrl
      && characterRecovery.characterProjectId === flowProjectId
      && Number(characterRecovery.characterSeed) === characterSeed
      ? {
          mediaId: characterRecovery.characterGeneratedMediaId,
          localUrl: characterRecovery.characterOutputUrl,
          projectId: characterRecovery.characterProjectId,
          seed: characterSeed,
        }
      : null;
    if (!character && characterRecovery.characterAcceptedMediaId) {
      throw new Error("Accepted shared Character checkpoint requires reconciliation; provider resubmit is blocked");
    }
    if (!character) {
      context.currentStep = "character.generate";
      await event(context, { type: "character.started" });
      character = await generateFlowMedia({
        provider: plan.provider,
        mediaType: "image",
        prompt: plan.characterPrompt,
        seed: characterSeed,
        projectId: flowProjectId,
        jobId: `${context.queueItemId}-character`,
        imageModel: "NARWHAL",
        referenceImageIds: [],
        onAccepted: (accepted) => event(context, {
          type: "character.accepted",
          media: {
            ...accepted,
            characterAcceptedMediaId: accepted.mediaId,
            characterProjectId: flowProjectId,
            characterSeed,
          },
        }),
      }, context);
      await event(context, {
        type: "character.completed",
        characterPrompt: plan.characterPrompt,
        media: {
          ...character,
          characterGeneratedMediaId: character.mediaId,
          characterOutputUrl: character.localUrl,
          characterProjectId: flowProjectId,
          characterSeed,
        },
      });
    }
    if (character.projectId !== flowProjectId || Number(character.seed) !== characterSeed) {
      throw new Error("Shared Character checkpoint identity does not match the Flow Project");
    }
    imageArtifactIds.add(character.mediaId);
    for (const scene of plan.scenes) {
      if (context.signal.aborted) throw new Error("Queue runner stopped");
      const recoveredImage = scene.recovery?.imageMediaId && scene.recovery?.sourceImageUrl
        && scene.recovery?.flowProjectId === flowProjectId
        && scene.recovery?.characterMediaId === character.mediaId
        ? {
            mediaId: scene.recovery.imageMediaId,
            localUrl: scene.recovery.sourceImageUrl,
            projectId: scene.recovery.flowProjectId,
          }
        : null;
      if (!recoveredImage && scene.recovery?.imageMediaId) {
        throw new Error(`Accepted Storyboard Scene ${scene.sceneNumber} checkpoint requires reconciliation; provider resubmit is blocked`);
      }
      let image = recoveredImage;
      if (!image) {
        context.currentStep = `scene.${scene.sceneNumber}.storyboard`;
        await event(context, { type: "scene.image.started", sceneId: scene.id });
        image = await generateFlowMedia({
          provider: plan.provider, mediaType: "image", prompt: scene.imagePrompt,
          projectId: flowProjectId, referenceImageIds: [character.mediaId], seed: scene.storyboardSeed,
          imageModel: "NARWHAL",
          onAccepted: (accepted) => event(context, {
            type: "scene.image.accepted", sceneId: scene.id,
            media: { ...accepted, characterMediaId: character.mediaId },
          }),
          jobId: `${context.queueItemId}-scene-${scene.sceneNumber}-storyboard`,
        }, context);
        if (!image.referenceImageIds?.includes(character.mediaId)) {
          throw new Error("Storyboard generation did not use its Scene Character mediaId");
        }
        await event(context, {
          type: "scene.image.completed", sceneId: scene.id,
          media: { ...image, sourceImageUrl: image.localUrl, characterMediaId: character.mediaId },
        });
      }
      if (image.projectId !== flowProjectId || image.mediaId === character.mediaId || imageArtifactIds.has(image.mediaId)) {
        throw new Error(`Storyboard Scene ${scene.sceneNumber} artifact identity is invalid`);
      }
      imageArtifactIds.add(image.mediaId);
      const recoveredVideoFile = localFileForUrl(scene.recovery?.outputUrl || "", context.mediaDir);
      const recoveredVideo = scene.recovery?.videoMediaId && scene.recovery?.workflowId && scene.recovery?.outputUrl
        && scene.recovery?.videoModel === videoConfig.videoModel
        && Number.isFinite(Number(scene.recovery?.durationSeconds))
        && Number(scene.recovery?.durationSeconds) > 0
        && recoveredVideoFile && fs.existsSync(recoveredVideoFile)
        ? {
            mediaId: scene.recovery.videoMediaId,
            workflowId: scene.recovery.workflowId,
            projectId: flowProjectId,
            localUrl: scene.recovery.outputUrl,
            localFile: recoveredVideoFile,
            videoModel: videoConfig.videoModel,
            durationSeconds: Number(scene.recovery.durationSeconds),
            videoGenerationMode: scene.recovery.videoGenerationMode || "",
            referenceImageIds: Array.isArray(scene.recovery.referenceImageIds) ? scene.recovery.referenceImageIds : [],
          }
        : null;
      if (!recoveredVideo && scene.recovery?.videoMediaId) {
        throw new Error(`Completed Video Scene ${scene.sceneNumber} checkpoint is incomplete; provider resubmit is blocked`);
      }
      let sceneVideo = recoveredVideo;
      if (!sceneVideo) {
        context.currentStep = `scene.${scene.sceneNumber}.video`;
        await event(context, { type: "scene.video.started", sceneId: scene.id });
        sceneVideo = await generateFlowMedia({
          provider: plan.provider, mediaType: "video", prompt: scene.videoPrompt,
          projectId: flowProjectId, startImageMediaId: image.mediaId,
          videoModel: videoConfig.videoModel, durationSeconds: videoConfig.durationSeconds,
          seed: scene.videoSeed,
          acceptedCheckpoint: scene.recovery?.pendingMediaName ? scene.recovery : null,
          onAccepted: (accepted) => event(context, {
            type: "scene.video.accepted", sceneId: scene.id,
            media: { ...accepted, videoModel: videoConfig.videoModel, durationSeconds: videoConfig.durationSeconds },
          }),
          jobId: `${context.queueItemId}-scene-${scene.sceneNumber}`,
        }, context);
        if (sceneVideo.videoGenerationMode !== "VIDEO_GENERATION_MODE_REFERENCE_TO_VIDEO"
          || !sceneVideo.referenceImageIds?.includes(image.mediaId)) {
          throw new Error("Abra video result did not preserve Reference-to-Video Storyboard lineage");
        }
        await event(context, {
          type: "scene.video.completed", sceneId: scene.id,
          media: {
            ...sceneVideo, sourceImageUrl: image.localUrl, imageMediaId: image.mediaId,
            videoMediaId: sceneVideo.mediaId,
            videoGenerationMode: sceneVideo.videoGenerationMode,
            referenceImageIds: sceneVideo.referenceImageIds,
            videoModel: videoConfig.videoModel,
            actualDurationSeconds: sceneVideo.durationSeconds,
            modelDurationSeconds: videoConfig.durationSeconds,
            durationSeconds: sceneVideo.durationSeconds,
          },
        });
      }
      if (sceneVideo.videoGenerationMode !== "VIDEO_GENERATION_MODE_REFERENCE_TO_VIDEO"
        || !sceneVideo.referenceImageIds?.includes(image.mediaId)) {
        throw new Error(`Video Scene ${scene.sceneNumber} does not preserve its Storyboard lineage`);
      }
      if (videoArtifactIds.has(sceneVideo.mediaId)) throw new Error("Each scene must have a distinct generated Video mediaId");
      videoArtifactIds.add(sceneVideo.mediaId);
      clips.push({ ...sceneVideo, sceneNumber: scene.sceneNumber });
    }
    if (imageArtifactIds.size !== plan.scenes.length + 1 || videoArtifactIds.size !== plan.scenes.length) {
      throw new Error("Shared Character workflow did not produce exactly one Character and one Storyboard image per scene");
    }
    if (clips.length !== plan.scenes.length || clips.some((clip) => !clip.localUrl || !clip.localFile || !clip.mediaId || !clip.workflowId)) {
      throw new Error("One or more scene clips are missing; final output was not created");
    }
    const actualClipDurations = clips.map((clip, index) => validateVideoFile(
      clip.localFile,
      videoConfig.durationSeconds,
      `Scene ${index + 1}`,
    ));
    context.currentStep = "final.merge";
    await event(context, { type: "queue.finalizing", sceneCount: clips.length });
    const modelAggregateDuration = clips.length * videoConfig.durationSeconds;
    const probedAggregateDuration = actualClipDurations.reduce((sum, duration) => sum + duration, 0);
    const sceneVideoMediaIds = clips.map((clip) => clip.mediaId);
    const finalRecovery = plan.runtime?.finalMerge;
    const recoveredFinalFile = localFileForUrl(finalRecovery?.localUrl || "", context.mediaDir);
    let final = finalRecovery?.videoModel === videoConfig.videoModel
      && Array.isArray(finalRecovery?.sceneVideoMediaIds)
      && finalRecovery.sceneVideoMediaIds.length === sceneVideoMediaIds.length
      && finalRecovery.sceneVideoMediaIds.every((mediaId, index) => mediaId === sceneVideoMediaIds[index])
      && recoveredFinalFile && fs.existsSync(recoveredFinalFile)
      ? {
          localUrl: finalRecovery.localUrl,
          localFile: recoveredFinalFile,
          durationSeconds: validateVideoFile(recoveredFinalFile, probedAggregateDuration, "Recovered merged video"),
          expectedDurationSeconds: probedAggregateDuration,
        }
      : null;
    if (!final) {
      if (clips.length === 1) {
        final = {
          localUrl: clips[0].localUrl,
          localFile: clips[0].localFile,
          durationSeconds: actualClipDurations[0],
          expectedDurationSeconds: actualClipDurations[0],
        };
      } else {
        final = await mergeSceneVideos(clips, context.queueItemId, context.mediaDir, context.mediaBaseUrl, {
          videoModel: videoConfig.videoModel,
          sceneDurationSeconds: videoConfig.durationSeconds,
        });
        await event(context, {
          type: "queue.merge.completed",
          sceneCount: clips.length,
          media: {
            localUrl: final.localUrl,
            videoModel: videoConfig.videoModel,
            expectedDurationSeconds: probedAggregateDuration,
            actualDurationSeconds: final.durationSeconds,
            modelDurationSeconds: modelAggregateDuration,
            sceneVideoMediaIds,
          },
        });
      }
    }
    const actualAggregateDuration = validateVideoFile(final.localFile, probedAggregateDuration, "Final merged video");
    await event(context, {
      type: "queue.completed", sceneCount: clips.length, durationSeconds: actualAggregateDuration,
      videoModel: videoConfig.videoModel,
      media: {
        localUrl: final.localUrl,
        videoModel: videoConfig.videoModel,
        durationSeconds: actualAggregateDuration,
        expectedDurationSeconds: probedAggregateDuration,
        actualDurationSeconds: actualAggregateDuration,
        modelDurationSeconds: modelAggregateDuration,
        sceneVideoMediaIds,
      },
    });
    context.state = "completed";
    context.result = {
      outputUrl: final.localUrl,
      sceneCount: clips.length,
      flowProjectId,
      videoModel: videoConfig.videoModel,
      durationSeconds: actualAggregateDuration,
      actualDurationSeconds: actualAggregateDuration,
    };
  } catch (error) {
    const stopped = context.signal.aborted;
    context.state = stopped ? "stopped" : "failed";
    context.error = cleanError(error);
    try { await event({ ...context, signal: AbortSignal.timeout(10_000) }, { type: stopped ? "queue.stopped" : "queue.failed", error: context.error, step: context.currentStep || "runner.unknown" }); } catch {}
  } finally {
    try { await context.onGenerationTerminal?.(); } catch {}
    context.finishedAt = new Date().toISOString();
    setTimeout(() => active.delete(context.queueItemId), 60_000).unref?.();
  }
}

export function startProjectRunner(queueItemId, options) {
  if (!queueItemId || typeof queueItemId !== "string") throw new Error("queueItemId is required");
  if ([...active.values()].some((runner) => runner.state === "processing")) throw new Error("A queue runner is already processing");
  const controller = new AbortController();
  const context = {
    queueItemId, controller, signal: controller.signal, state: "processing", startedAt: new Date().toISOString(),
    appBaseUrl: options.appBaseUrl, mediaDir: options.mediaDir, mediaBaseUrl: options.mediaBaseUrl,
    extensionCommand: options.extensionCommand,
    accountProvider: options.accountProvider,
    refreshAccount: options.refreshAccount,
    onGenerationTerminal: options.onGenerationTerminal,
    grokSessionProvider: options.grokSessionProvider,
    extensionInstallId: options.extensionInstallId,
  };
  active.set(queueItemId, context);
  void run(context);
  return publicRunner(context);
}

function localFileForUrl(value, mediaDir) {
  try {
    const url = new URL(value);
    const name = decodeURIComponent(url.pathname.split("/").pop() || "");
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) return "";
    return path.join(mediaDir, name);
  } catch {
    return "";
  }
}

export function stopProjectRunner(queueItemId) {
  const runner = active.get(queueItemId);
  if (!runner || runner.state !== "processing") throw new Error("Queue runner is not processing");
  runner.controller.abort();
  return publicRunner(runner);
}

export function projectRunnerStatus() {
  return [...active.values()].map(publicRunner);
}

function publicRunner(runner) {
  return {
    queueItemId: runner.queueItemId, state: runner.state, startedAt: runner.startedAt,
    finishedAt: runner.finishedAt || null, error: runner.error || null, result: runner.result || null,
  };
}
