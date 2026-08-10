import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const EXTENSION_PROTOCOL_VERSION = 4;
export const EXPECTED_EXTENSION_VERSION = "0.14.0";
export const REQUIRED_FLOW_CAPABILITIES = Object.freeze([
  "ping", "status", "ensureFlowTab", "harvestLabs", "mintCaptcha", "refreshCaptcha", "connectProvider", "generateGrok", "scanTikTokProfile", "publishTikTok",
]);

const PROFILE_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_PROFILE_ROWS = 12;

const sockets = new Map();
const waiters = new Set();
const profileFile = path.resolve(process.env.BLUE_VIRAL_EXTENSION_PROFILES_FILE
  || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Blue Viral", "extension-profiles.json"));

function readProfiles() {
  try {
    const parsed = JSON.parse(fs.readFileSync(profileFile, "utf8")) || {};
    const now = Date.now();
    const rows = Object.entries(parsed)
      .filter(([, profile]) => {
        if (profile?.connected) return true;
        const lastSeen = Date.parse(profile?.lastSeen || profile?.lastDisconnectAt || profile?.lastConnectedAt || profile?.firstSeen || "");
        return Number.isFinite(lastSeen) && now - lastSeen <= PROFILE_RETENTION_MS;
      })
      .sort((left, right) => Date.parse(right[1]?.lastSeen || "") - Date.parse(left[1]?.lastSeen || ""))
      .slice(0, MAX_PROFILE_ROWS);
    return Object.fromEntries(rows);
  } catch {
    return {};
  }
}

function persist(meta) {
  if (!meta?.installId) return;
  const rows = readProfiles();
  const prior = rows[meta.installId] || {};
  rows[meta.installId] = {
    ...prior,
    installId: meta.installId,
    profileLabel: meta.profileLabel,
    extensionRole: meta.extensionRole,
    version: meta.version,
    protocolVersion: meta.protocolVersion,
    capabilities: meta.capabilities,
    missingCapabilities: meta.missingCapabilities,
    unexpectedCapabilities: meta.unexpectedCapabilities,
    duplicateCapabilities: meta.duplicateCapabilities,
    malformedCapabilities: meta.malformedCapabilities,
    compatible: meta.compatible,
    compatibilityError: meta.compatibilityError,
    connected: meta.connected,
    reconnectCount: meta.reconnectCount || 0,
    lastConnectedAt: meta.connectedAt || prior.lastConnectedAt || null,
    lastDisconnectAt: meta.lastDisconnectAt || prior.lastDisconnectAt || null,
    lastCloseCode: meta.lastCloseCode ?? prior.lastCloseCode ?? null,
    lastCloseCategory: meta.lastCloseCategory || prior.lastCloseCategory || null,
    firstSeen: prior.firstSeen || meta.connectedAt,
    lastSeen: meta.lastSeen,
  };
  fs.mkdirSync(path.dirname(profileFile), { recursive: true });
  fs.writeFileSync(profileFile, `${JSON.stringify(rows, null, 2)}\n`, { mode: 0o600 });
}

export function evaluateExtensionHello(hello = {}) {
  const installId = typeof hello.installId === "string" ? hello.installId.trim().slice(0, 128) : "";
  const version = String(hello.version || hello.extensionVersion || "").trim();
  const protocolVersion = Number(hello.protocolVersion || 0);
  const rawCapabilities = hello.capabilities;
  const wellFormedArray = Array.isArray(rawCapabilities);
  const malformedCapabilities = !wellFormedArray || rawCapabilities.some((value) =>
    typeof value !== "string"
    || value !== value.trim()
    || !/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(value));
  const stringCapabilities = wellFormedArray
    ? rawCapabilities.filter((value) => typeof value === "string" && value === value.trim() && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(value))
    : [];
  const counts = new Map();
  for (const capability of stringCapabilities) counts.set(capability, (counts.get(capability) || 0) + 1);
  const duplicateCapabilities = [...counts.entries()].filter(([, count]) => count > 1).map(([value]) => value).sort();
  const capabilities = [...counts.keys()].sort();
  const missingCapabilities = REQUIRED_FLOW_CAPABILITIES.filter((value) => !capabilities.includes(value));
  const unexpectedCapabilities = capabilities.filter((value) => !REQUIRED_FLOW_CAPABILITIES.includes(value));
  const errors = [];
  if (!installId) errors.push("missing installId");
  if (version !== EXPECTED_EXTENSION_VERSION) errors.push(`extension ${version || "unknown"} != ${EXPECTED_EXTENSION_VERSION}`);
  if (protocolVersion !== EXTENSION_PROTOCOL_VERSION) errors.push(`protocol ${protocolVersion || "unknown"} != ${EXTENSION_PROTOCOL_VERSION}`);
  if (malformedCapabilities) errors.push("malformed capabilities");
  if (missingCapabilities.length) errors.push(`missing capabilities: ${missingCapabilities.join(", ")}`);
  if (unexpectedCapabilities.length) errors.push(`unexpected capabilities: ${unexpectedCapabilities.join(", ")}`);
  if (duplicateCapabilities.length) errors.push(`duplicate capabilities: ${duplicateCapabilities.join(", ")}`);
  return {
    installId,
    profileLabel: String(hello.profileLabel || `Chrome ${installId.slice(-4)}`).trim().slice(0, 80),
    extensionRole: String(hello.extensionRole || "main"),
    version, protocolVersion, capabilities,
    missingCapabilities,
    unexpectedCapabilities,
    duplicateCapabilities,
    malformedCapabilities,
    compatible: errors.length === 0,
    compatibilityError: errors.join("; "),
  };
}

export function registerExtension(socket, hello = {}) {
  const now = new Date().toISOString();
  const evaluated = evaluateExtensionHello(hello);
  const prior = readProfiles()[evaluated.installId] || {};
  const meta = {
    ...evaluated,
    connected: true,
    connectedAt: now,
    lastSeen: now,
    reconnectCount: Number(prior.reconnectCount || 0) + (prior.firstSeen ? 1 : 0),
    lastDisconnectAt: prior.lastDisconnectAt || null,
    lastCloseCode: prior.lastCloseCode ?? null,
    lastCloseCategory: prior.lastCloseCategory || null,
  };
  sockets.set(socket, meta);
  persist(meta);
  for (const waiter of [...waiters]) {
    if (!meta.compatible || (waiter.installId && waiter.installId !== meta.installId)) continue;
    waiters.delete(waiter);
    clearTimeout(waiter.timer);
    waiter.signal?.removeEventListener("abort", waiter.abort);
    waiter.resolve({ socket, meta });
  }
  return meta;
}

export function touchExtension(socket) {
  const meta = sockets.get(socket);
  if (!meta) return null;
  meta.lastSeen = new Date().toISOString();
  return meta;
}

export function closeReasonCategory(code) {
  if (code === 1000) return "normal";
  if ([1001, 1012, 1013].includes(code)) return "restart";
  if ([1002, 1003, 1007, 1008, 1009].includes(code)) return "protocol";
  if ([1005, 1006, 1011].includes(code)) return "network";
  return "unknown";
}

export function unregisterExtension(socket, diagnostic = {}) {
  const meta = sockets.get(socket);
  sockets.delete(socket);
  if (meta) {
    meta.connected = false;
    meta.lastSeen = new Date().toISOString();
    meta.lastDisconnectAt = meta.lastSeen;
    meta.lastCloseCode = Number.isInteger(diagnostic.code) ? diagnostic.code : null;
    meta.lastCloseCategory = diagnostic.category || closeReasonCategory(meta.lastCloseCode);
    persist(meta);
  }
  return meta || null;
}

export function markExtensionHeartbeat(socket, direction) {
  const meta = touchExtension(socket);
  if (!meta) return null;
  meta.lastHeartbeatAt = meta.lastSeen;
  meta.lastHeartbeatDirection = direction === "extension" ? "extension" : "bridge";
  return meta;
}

export function resolveExtension(installId = "") {
  const candidates = [...sockets.entries()]
    .filter(([socket, meta]) => socket.readyState === 1 && meta.compatible && (!installId || meta.installId === installId))
    .sort((a, b) => a[1].lastSeen.localeCompare(b[1].lastSeen));
  if (!candidates.length) return null;
  const [socket, meta] = candidates[candidates.length - 1];
  return { socket, meta };
}

export function waitForExtension(installId = "", options = {}) {
  const current = resolveExtension(installId);
  if (current) return Promise.resolve(current);
  const timeoutMs = Math.max(1, Number(options.timeoutMs || 45_000));
  const signal = options.signal;
  if (signal?.aborted) return Promise.reject(Object.assign(new Error("Queue runner stopped"), { code: "ABORT_ERR" }));
  return new Promise((resolve, reject) => {
    const waiter = { installId, resolve, reject, signal, timer: null, abort: null };
    waiter.abort = () => {
      waiters.delete(waiter);
      clearTimeout(waiter.timer);
      reject(Object.assign(new Error("Queue runner stopped"), { code: "ABORT_ERR" }));
    };
    waiter.timer = setTimeout(() => {
      waiters.delete(waiter);
      signal?.removeEventListener("abort", waiter.abort);
      reject(Object.assign(new Error(`compatible Extension ${EXPECTED_EXTENSION_VERSION} did not reconnect within ${timeoutMs}ms`), { code: "EXTENSION_RECONNECT_TIMEOUT" }));
    }, timeoutMs);
    waiter.timer.unref?.();
    signal?.addEventListener("abort", waiter.abort, { once: true });
    waiters.add(waiter);
  });
}

export function extensionProfiles() {
  const persisted = readProfiles();
  for (const meta of sockets.values()) {
    if (meta.installId) persisted[meta.installId] = { ...(persisted[meta.installId] || {}), ...meta };
  }
  return Object.values(persisted).map((profile) => ({
    ...profile,
    connected: [...sockets.values()].some((meta) => meta.installId === profile.installId && meta.connected),
  }));
}

export function extensionCompatibility() {
  const active = resolveExtension();
  const profiles = extensionProfiles();
  const mismatches = profiles
    .filter((profile) => profile.connected && !profile.compatible)
    .map((profile) => ({
      installId: profile.installId,
      profileLabel: profile.profileLabel,
      version: profile.version,
      protocolVersion: profile.protocolVersion,
      missingCapabilities: profile.missingCapabilities || [],
      unexpectedCapabilities: profile.unexpectedCapabilities || [],
      duplicateCapabilities: profile.duplicateCapabilities || [],
      malformedCapabilities: Boolean(profile.malformedCapabilities),
      compatibilityError: profile.compatibilityError || "incompatible Extension",
    }));
  return {
    ok: Boolean(active),
    expectedVersion: EXPECTED_EXTENSION_VERSION,
    protocolVersion: EXTENSION_PROTOCOL_VERSION,
    requiredCapabilities: REQUIRED_FLOW_CAPABILITIES,
    active: active ? { installId: active.meta.installId, profileLabel: active.meta.profileLabel, version: active.meta.version } : null,
    mismatches,
    profiles,
  };
}

export function requireExactExtension(compatibility = extensionCompatibility()) {
  if (compatibility.ok) return compatibility;
  const mismatch = compatibility.mismatches?.[0];
  const detail = mismatch?.compatibilityError ? `: ${mismatch.compatibilityError}` : "";
  const error = new Error(`Reload Blue Viral Extension ${EXPECTED_EXTENSION_VERSION}; exact capabilities are required${detail}`);
  error.code = "EXTENSION_CAPABILITY_MISMATCH";
  throw error;
}
