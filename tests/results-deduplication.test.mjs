import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalOutputIdentity,
  deduplicateResults,
  normalizeOutputUrl,
  selectTopLevelResults,
} from "../lib/data/result-deduplication.mjs";

const base = {
  projectId: "prj-one",
  projectTitle: "Career Story",
  provider: "google-flow",
  status: "completed",
  durationSeconds: 8,
  createdAt: "2026-08-03T12:00:00.000Z",
  updatedAt: "2026-08-03T12:00:00.000Z",
};

test("one-scene duplicate selects the aggregate and merges scene metadata", () => {
  const outputUrl = "http://127.0.0.1:8787/media/queue-scene-1-video.mp4";
  const rows = [
    {
      ...base,
      id: "result-aggregate",
      sceneId: null,
      outputUrl,
      metadata: { stage: "queue.completed", sceneCount: 1 },
      createdAt: "2026-08-03T12:01:00.000Z",
    },
    {
      ...base,
      id: "result-scene",
      sceneId: "scene-1",
      outputUrl,
      metadata: { stage: "scene.video.completed", sourceImageUrl: "/media/storyboard.jpg", videoMediaId: "media-video" },
    },
  ];

  const actual = deduplicateResults(rows);
  assert.equal(actual.length, 1);
  assert.equal(actual[0].id, "result-aggregate");
  assert.equal(actual[0].sceneId, null);
  assert.equal(actual[0].metadata.stage, "queue.completed");
  assert.equal(actual[0].metadata.sceneCount, 1);
  assert.equal(actual[0].metadata.sourceImageUrl, "/media/storyboard.jpg");
  assert.equal(actual[0].metadata.videoMediaId, "media-video");
});

test("multi-scene distinct outputs remain visible even when filenames match", () => {
  const rows = [
    { ...base, id: "result-scene-1", sceneId: "scene-1", outputUrl: "http://127.0.0.1:8787/media/run-a/output.mp4", metadata: {} },
    { ...base, id: "result-scene-2", sceneId: "scene-2", outputUrl: "http://127.0.0.1:8787/media/run-b/output.mp4", metadata: {} },
  ];

  const actual = deduplicateResults(rows);
  assert.deepEqual(actual.map((item) => item.id), ["result-scene-1", "result-scene-2"]);
  assert.notEqual(canonicalOutputIdentity(rows[0]), canonicalOutputIdentity(rows[1]));
});

test("merged aggregate stays distinct from its scene clips", () => {
  const rows = [
    { ...base, id: "result-final", sceneId: null, outputUrl: "/media/run/final.mp4", durationSeconds: 16, metadata: { stage: "queue.completed", sceneCount: 2 } },
    { ...base, id: "result-scene-1", sceneId: "scene-1", outputUrl: "/media/run/scene-1.mp4", metadata: { sceneNumber: 1 } },
    { ...base, id: "result-scene-2", sceneId: "scene-2", outputUrl: "/media/run/scene-2.mp4", metadata: { sceneNumber: 2 } },
  ];

  const actual = deduplicateResults(rows);
  assert.equal(actual.length, 3);
  assert.equal(actual[0].id, "result-final");
  assert.equal(actual[0].durationSeconds, 16);
});

test("two-scene completed project exposes exactly one merged final gallery card", () => {
  const rows = [
    { ...base, id: "result-final", sceneId: null, queueItemId: "queue-1", queueStatus: "completed", outputUrl: "/media/run/final.mp4", durationSeconds: 20.011, metadata: { stage: "queue.completed", sceneCount: 2, actualDurationSeconds: 20.011 } },
    { ...base, id: "result-scene-1", sceneId: "scene-1", queueItemId: "queue-1", queueStatus: "completed", outputUrl: "/media/run/scene-1.mp4", durationSeconds: 10.006, metadata: { stage: "scene.video.completed", sceneCount: 2 } },
    { ...base, id: "result-scene-2", sceneId: "scene-2", queueItemId: "queue-1", queueStatus: "completed", outputUrl: "/media/run/scene-2.mp4", durationSeconds: 10.006, metadata: { stage: "scene.video.completed", sceneCount: 2 } },
  ];

  const actual = selectTopLevelResults(rows);
  assert.equal(actual.length, 1);
  assert.equal(actual[0].id, "result-final");
  assert.equal(actual[0].durationSeconds, 20.011);
});

test("single-scene legacy completion exposes one canonical scene output", () => {
  const rows = [
    { ...base, id: "result-scene", sceneId: "scene-1", queueItemId: "queue-1", queueStatus: "completed", outputUrl: "/media/run/scene-1.mp4", metadata: { sceneCount: 1 } },
  ];
  assert.deepEqual(selectTopLevelResults(rows).map((item) => item.id), ["result-scene"]);
});

test("multi-scene intermediates without a final do not create a fake completed card", () => {
  const rows = [
    { ...base, id: "result-scene-1", sceneId: "scene-1", queueItemId: "queue-1", queueStatus: "processing", outputUrl: "/media/run/scene-1.mp4", metadata: { sceneCount: 2 } },
    { ...base, id: "result-scene-2", sceneId: "scene-2", queueItemId: "queue-1", queueStatus: "processing", outputUrl: "/media/run/scene-2.mp4", metadata: { sceneCount: 2 } },
  ];
  assert.deepEqual(selectTopLevelResults(rows), []);
});

test("reconciled and retried finals collapse to the newest project final", () => {
  const rows = [
    { ...base, id: "result-old", sceneId: null, queueItemId: "queue-old", queueStatus: "completed", outputUrl: "/media/run/old-final.mp4", metadata: { sceneCount: 2 }, updatedAt: "2026-08-03T12:01:00.000Z" },
    { ...base, id: "result-reconciled", sceneId: null, queueItemId: "queue-new", queueStatus: "completed", outputUrl: "/media/run/new-final.mp4", metadata: { sceneCount: 2 }, updatedAt: "2026-08-03T12:02:00.000Z" },
    { ...base, id: "result-reconciled-copy", sceneId: null, queueItemId: "queue-new", queueStatus: "completed", outputUrl: "/media/run/new-final.mp4#player", metadata: { sceneCount: 2 }, updatedAt: "2026-08-03T12:02:00.000Z" },
  ];
  assert.deepEqual(selectTopLevelResults(rows).map((item) => item.id), ["result-reconciled"]);
});

test("normalization removes fragments and query ordering without using basename identity", () => {
  assert.equal(
    normalizeOutputUrl("HTTP://Example.test:80/media/video.mp4?b=2&a=1#player"),
    "http://example.test/media/video.mp4?a=1&b=2",
  );
  assert.notEqual(
    normalizeOutputUrl("/first/same-name.mp4"),
    normalizeOutputUrl("/second/same-name.mp4"),
  );
});
