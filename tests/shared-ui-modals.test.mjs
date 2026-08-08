import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import {
  CHARACTER_GENERATION_PLACEHOLDER,
  dashboardCharacterPreview,
} from "../lib/client/dashboard-character-preview.mjs";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("Dashboard uses pending art only after a run starts and switches immediately to the Character image", () => {
  assert.deepEqual(dashboardCharacterPreview({ queueStatus: "queued", startedAt: null }), {
    kind: "fallback", source: null,
  });
  assert.deepEqual(dashboardCharacterPreview({ queueStatus: "processing", startedAt: null }), {
    kind: "pending", source: CHARACTER_GENERATION_PLACEHOLDER,
  });
  assert.deepEqual(dashboardCharacterPreview({ queueStatus: "stopped", startedAt: "2026-08-05T00:00:00Z" }), {
    kind: "pending", source: CHARACTER_GENERATION_PLACEHOLDER,
  });
  assert.deepEqual(dashboardCharacterPreview({
    characterImageUrl: " http://127.0.0.1:8787/media/character.png ",
    queueStatus: "processing",
    startedAt: "2026-08-05T00:00:00Z",
  }), { kind: "character", source: "http://127.0.0.1:8787/media/character.png" });
});

test("the production placeholder is bundled and never submitted as Character data", async () => {
  await access(new URL(`../public${CHARACTER_GENERATION_PLACEHOLDER}`, import.meta.url));
  const [dashboard, characters, projects, queue] = await Promise.all([
    read("app/dashboard-client.tsx"),
    read("lib/data/characters.ts"),
    read("lib/data/projects.ts"),
    read("lib/data/queue.ts"),
  ]);
  assert.match(dashboard, /dashboardCharacterPreview/);
  assert.doesNotMatch(`${characters}\n${projects}\n${queue}`, /character-generation-pending\.png/);
});

test("shared modal provides centered accessible keyboard and focus behavior", async () => {
  const [modal, css] = await Promise.all([
    read("app/shared-modals.tsx"),
    read("app/shared-modals.css"),
  ]);
  assert.match(modal, /role="dialog" aria-modal="true" aria-labelledby=/);
  assert.match(modal, /event\.key === "Escape"/);
  assert.match(modal, /event\.key !== "Tab"/);
  assert.match(modal, /document\.body\.style\.overflow = "hidden"/);
  assert.match(modal, /previousFocus\?\.focus\(\)/);
  assert.match(modal, /event\.target === event\.currentTarget/);
  assert.match(css, /position:fixed;inset:0/);
  assert.match(css, /place-items:center/);
  assert.match(css, /@media\(max-width:640px\)/);
});

test("Final video play buttons open a native controlled modal and cleanup playback", async () => {
  const [modal, dashboard, results] = await Promise.all([
    read("app/shared-modals.tsx"),
    read("app/dashboard-client.tsx"),
    read("app/results/results-client.tsx"),
  ]);
  assert.match(modal, /<video[^>]+controls autoPlay playsInline preload="metadata"/);
  assert.match(modal, /video\.pause\(\)/);
  assert.match(modal, /video\.currentTime = 0/);
  assert.match(modal, /projectTitle/);
  assert.match(modal, /projectId/);
  assert.match(dashboard, /<VideoPlayButton[\s\S]*setSelectedVideo\(result\)/);
  assert.match(results, /<VideoPlayButton[\s\S]*setSelectedVideo\(item\)/);
  assert.doesNotMatch(`${dashboard}\n${results}`, /window\.location|location\.href/);
});

test("Dashboard Results and Characters use one guarded custom delete confirmation", async () => {
  const [modal, dashboard, results, characters] = await Promise.all([
    read("app/shared-modals.tsx"),
    read("app/dashboard-client.tsx"),
    read("app/results/results-client.tsx"),
    read("app/characters/characters-client.tsx"),
  ]);
  const scoped = `${dashboard}\n${results}\n${characters}`;
  assert.doesNotMatch(scoped, /window\.(?:confirm|alert|prompt)|\b(?:confirm|alert|prompt)\s*\(/);
  assert.equal((scoped.match(/<ConfirmDeleteModal/g) || []).length, 3);
  assert.match(modal, /confirmGuardRef\.current/);
  assert.match(modal, /disabled=\{pending\}/);
  assert.match(modal, /role="alert"/);
  assert.match(modal, />Cancel</);
  assert.match(modal, /"Delete"/);
  assert.match(dashboard, /method: "DELETE"/);
  assert.match(results, /method: "DELETE"/);
  assert.match(characters, /method: "DELETE"/);
});
