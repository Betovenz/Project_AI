import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { flowAccountPresentation, normalizeFlowAccountStatus } from "../lib/client/flow-account-status.mjs";
import { grokAccountPresentation, normalizeGrokAccountStatus } from "../lib/client/grok-account-status.mjs";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("Flow presentation covers every provider-safe connection state", () => {
  assert.equal(flowAccountPresentation(normalizeFlowAccountStatus(null, "checking")).connection, "Connecting");
  assert.equal(flowAccountPresentation(normalizeFlowAccountStatus({ connected: false, sessionState: "offline" })).connection, "Offline");
  assert.equal(flowAccountPresentation(normalizeFlowAccountStatus({ connected: true, sessionState: "login_required" })).connection, "Login required");
  assert.equal(flowAccountPresentation(normalizeFlowAccountStatus({ connected: true, sessionState: "expired" })).connection, "Session expired");
  assert.equal(flowAccountPresentation(normalizeFlowAccountStatus({ connected: false, sessionState: "unsupported" })).connection, "Unsupported");
  const connected = flowAccountPresentation(normalizeFlowAccountStatus({ connected: true, authenticated: true, sessionState: "authenticated", accountIdentifier: "selected-bound-account-with-a-very-long-address@example.test", remainingCredits: 17 }));
  assert.equal(connected.connection, "Connected");
  assert.equal(connected.account, "selected-bound-account-with-a-very-long-address@example.test");
});

test("Grok presentation is truthful and permanently labels generation as unreleased", () => {
  assert.equal(grokAccountPresentation(normalizeGrokAccountStatus(null, "checking")).connection, "Connecting");
  assert.equal(grokAccountPresentation(normalizeGrokAccountStatus({ connected: false, sessionState: "offline" })).connection, "Offline");
  assert.equal(grokAccountPresentation(normalizeGrokAccountStatus({ connected: true, sessionState: "login_required" })).connection, "Login required");
  assert.equal(grokAccountPresentation(normalizeGrokAccountStatus({ connected: true, sessionState: "expired" })).connection, "Session expired");
  assert.equal(grokAccountPresentation(normalizeGrokAccountStatus({ connected: false, sessionState: "unsupported" })).connection, "Unsupported");
  const connected = normalizeGrokAccountStatus({ connected: true, authenticated: true, sessionState: "authenticated", accountIdentifier: "selected-grok-account@example.test", generationEnabled: true });
  assert.equal(grokAccountPresentation(connected).connection, "Connected");
  assert.equal(connected.generationEnabled, false);
});

test("provider sidebar uses safe status/connect contracts, shared feedback and conservative refresh", async () => {
  const [component, flowStore, grokStore, css] = await Promise.all([
    read("app/flow-account-sidebar-status.tsx"), read("lib/client/flow-account-status-store.ts"), read("lib/client/grok-account-status-store.ts"), read("app/sidebar-flow-status.css"),
  ]);
  assert.match(flowStore, /\/api\/flow\/account-status/);
  assert.match(flowStore, /\/api\/flow\/connect/);
  assert.match(grokStore, /\/api\/grok\/status/);
  assert.match(grokStore, /\/api\/grok\/connect/);
  assert.match(grokStore, /interactive:\s*true/);
  assert.match(grokStore, /visibilitychange/);
  assert.match(grokStore, /30_000/);
  assert.match(component, /StatusToast/);
  assert.match(component, /Connect \/ Open Flow/);
  assert.match(component, /Connect \/ Open Grok/);
  assert.match(component, /Generation · Coming later/);
  assert.doesNotMatch(component, /window\.open|provider-window/);
  assert.match(css, /text-overflow:ellipsis/);
  assert.doesNotMatch(`${component}\n${flowStore}\n${grokStore}`, /accessToken|bearer|cookie|captcha|apiKey|installId|rawProfile|rawMetadata/i);
});

test("Pipeline connection contract exposes safe Grok endpoints and interactive capability", async () => {
  const [server, registry, protocol] = await Promise.all([
    read("bridge/server.mjs"), read("bridge/extension-registry.mjs"), read("extension/src/lib/protocol.js"),
  ]);
  assert.match(server, /\/api\/grok\/status/);
  assert.match(server, /\/api\/grok\/connect/);
  assert.match(server, /safeProviderError/);
  assert.match(registry, /connectProvider/);
  assert.match(protocol, /CONNECT_PROVIDER:\s*"connectProvider"/);
});
