import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "blue-viral-extension-registry-"));
process.env.BLUE_VIRAL_EXTENSION_PROFILES_FILE = path.join(root, "profiles.json");

const {
  EXPECTED_EXTENSION_VERSION,
  REQUIRED_FLOW_CAPABILITIES,
  extensionCompatibility,
  extensionProfiles,
  markExtensionHeartbeat,
  registerExtension,
  requireExactExtension,
  unregisterExtension,
  waitForExtension,
} = await import(`../bridge/extension-registry.mjs?test=${Date.now()}`);

const baseHello = {
  installId: "install-exact-profile",
  profileLabel: "Chrome QA",
  extensionRole: "main",
  version: EXPECTED_EXTENSION_VERSION,
  protocolVersion: 4,
  capabilities: [...REQUIRED_FLOW_CAPABILITIES],
};

function probe(hello, expectedCompatible) {
  const socket = { readyState: 1 };
  const queued = [{ id: "queue-1", status: "queued" }];
  const meta = registerExtension(socket, hello);
  assert.equal(meta.compatible, expectedCompatible);
  if (expectedCompatible) {
    assert.doesNotThrow(() => requireExactExtension(extensionCompatibility()));
    queued[0].status = "processing";
  } else {
    assert.throws(
      () => requireExactExtension(extensionCompatibility()),
      (error) => error.code === "EXTENSION_CAPABILITY_MISMATCH",
    );
    assert.equal(queued[0].status, "queued", "preflight incompatibility must not claim the queue");
  }
  unregisterExtension(socket);
  return meta;
}

test("exact protocol 4 capabilities are compatible", () => {
  const meta = probe(baseHello, true);
  assert.deepEqual(meta.capabilities, [...REQUIRED_FLOW_CAPABILITIES].sort());
  assert.deepEqual(meta.missingCapabilities, []);
  assert.deepEqual(meta.unexpectedCapabilities, []);
  assert.deepEqual(meta.duplicateCapabilities, []);
  assert.equal(meta.malformedCapabilities, false);
});

test("missing capability is incompatible and leaves queue unclaimed", () => {
  const meta = probe({
    ...baseHello,
    installId: "install-missing-profile",
    capabilities: REQUIRED_FLOW_CAPABILITIES.filter((value) => value !== "refreshCaptcha"),
  }, false);
  assert.deepEqual(meta.missingCapabilities, ["refreshCaptcha"]);
});

test("unexpected openProviderTab is incompatible and leaves queue unclaimed", () => {
  const meta = probe({
    ...baseHello,
    installId: "install-unexpected-profile",
    capabilities: [...REQUIRED_FLOW_CAPABILITIES, "openProviderTab"],
  }, false);
  assert.deepEqual(meta.unexpectedCapabilities, ["openProviderTab"]);
});

test("duplicate capability is incompatible and leaves queue unclaimed", () => {
  const meta = probe({
    ...baseHello,
    installId: "install-duplicate-profile",
    capabilities: [...REQUIRED_FLOW_CAPABILITIES, "mintCaptcha"],
  }, false);
  assert.deepEqual(meta.duplicateCapabilities, ["mintCaptcha"]);
});

test("legacy alias is incompatible and leaves queue unclaimed", () => {
  const meta = probe({
    ...baseHello,
    installId: "install-legacy-profile",
    capabilities: REQUIRED_FLOW_CAPABILITIES.map((value) => value === "mintCaptcha" ? "flow.mintCaptcha" : value),
  }, false);
  assert.equal(meta.malformedCapabilities, true);
  assert.deepEqual(meta.missingCapabilities, ["mintCaptcha"]);
});

test("malformed capability payload is incompatible and leaves queue unclaimed", () => {
  const meta = probe({
    ...baseHello,
    installId: "install-malformed-profile",
    capabilities: [...REQUIRED_FLOW_CAPABILITIES, { action: "status" }],
  }, false);
  assert.equal(meta.malformedCapabilities, true);
});

test("status compatibility exposes only safe mismatch diagnostics", () => {
  const socket = { readyState: 1 };
  registerExtension(socket, {
    ...baseHello,
    installId: "install-status-profile",
    capabilities: REQUIRED_FLOW_CAPABILITIES.filter((value) => value !== "status").concat("openProviderTab"),
  });
  const compatibility = extensionCompatibility();
  assert.equal(compatibility.ok, false);
  assert.equal(compatibility.mismatches.length, 1);
  assert.deepEqual(compatibility.mismatches[0].missingCapabilities, ["status"]);
  assert.deepEqual(compatibility.mismatches[0].unexpectedCapabilities, ["openProviderTab"]);
  assert.equal(Object.hasOwn(compatibility.mismatches[0], "cookie"), false);
  assert.equal(Object.hasOwn(compatibility.mismatches[0], "token"), false);
  unregisterExtension(socket);
});

test("reconnect wait is pinned to the exact Chrome profile", async () => {
  const socketA = { readyState: 1 };
  const socketB = { readyState: 1 };
  registerExtension(socketA, { ...baseHello, installId: "install-profile-a" });
  registerExtension(socketB, { ...baseHello, installId: "install-profile-b" });
  unregisterExtension(socketA, { code: 1006, category: "network" });
  const waiting = waitForExtension("install-profile-a", { timeoutMs: 1_000 });
  const replacementA = { readyState: 1 };
  setTimeout(() => registerExtension(replacementA, { ...baseHello, installId: "install-profile-a" }), 25);
  const selected = await waiting;
  assert.equal(selected.socket, replacementA);
  assert.equal(selected.meta.installId, "install-profile-a");
  assert.notEqual(selected.socket, socketB);
  unregisterExtension(replacementA);
  unregisterExtension(socketB);
});

test("disconnect diagnostics and heartbeat metadata are redacted", () => {
  const socket = { readyState: 1 };
  registerExtension(socket, { ...baseHello, installId: "install-diagnostic" });
  markExtensionHeartbeat(socket, "bridge");
  unregisterExtension(socket, { code: 1006, category: "network", reason: "secret must not persist" });
  const profile = extensionProfiles().find((row) => row.installId === "install-diagnostic");
  assert.equal(profile.lastCloseCode, 1006);
  assert.equal(profile.lastCloseCategory, "network");
  assert.equal(profile.connected, false);
  assert.equal(JSON.stringify(profile).includes("secret must not persist"), false);
  assert.equal(Object.hasOwn(profile, "reason"), false);
});

test("reconnect resume preserves charged checkpoint identifiers", async () => {
  const charged = { flowProjectId: "flow-uuid-one", characterMediaId: "character-media-one", chargeCount: 2 };
  const socket = { readyState: 1 };
  registerExtension(socket, { ...baseHello, installId: "install-resume" });
  unregisterExtension(socket, { code: 1006, category: "network" });
  const waiting = waitForExtension("install-resume", { timeoutMs: 1_000 });
  const replacement = { readyState: 1 };
  setTimeout(() => registerExtension(replacement, { ...baseHello, installId: "install-resume" }), 25);
  await waiting;
  assert.deepEqual(charged, { flowProjectId: "flow-uuid-one", characterMediaId: "character-media-one", chargeCount: 2 });
  unregisterExtension(replacement);
});

test("active matching profile wins and stale disconnected profile diagnostics are pruned", async () => {
  const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  await writeFile(process.env.BLUE_VIRAL_EXTENSION_PROFILES_FILE, JSON.stringify({
    "stale-install": {
      installId: "stale-install",
      profileLabel: "Old Chrome",
      connected: false,
      compatible: true,
      lastSeen: old,
    },
  }));
  const currentSocket = { readyState: 1 };
  registerExtension(currentSocket, { ...baseHello, installId: "current-install", profileLabel: "Current Chrome" });
  const compatibility = extensionCompatibility();
  assert.equal(compatibility.ok, true);
  assert.equal(compatibility.active.installId, "current-install");
  assert.equal(extensionProfiles().some((row) => row.installId === "stale-install"), false);
  unregisterExtension(currentSocket);
});

test.after(async () => {
  delete process.env.BLUE_VIRAL_EXTENSION_PROFILES_FILE;
  await rm(root, { recursive: true, force: true });
});
