import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import {
  CharacterFlowError,
  connectFlowAccount,
  flowConnectionStatus,
  publicCharacterFlowError,
  runCharacterGenerate,
  selectFlowAccount,
} from "./character-flow.mjs";
import { isAllowedExtensionOrigin } from "./security.mjs";
import { generateFlowMedia, getFlowCredits, probeFlowSession, cleanError } from "./flow-engine.mjs";
import { projectRunnerStatus, startProjectRunner, stopProjectRunner } from "./project-runner.mjs";
import { ensureRunnerSessionReady } from "./runner-preflight.mjs";
import { createFlowAccountStatusService } from "./flow-account-status.mjs";
import { grokSessionCredentials, grokSessionStatus, persistGrokSession } from "./provider-session-store.mjs";
import {
  addTikTokPostLog,
  deleteTikTokAccount,
  listTikTokAccounts,
  listTikTokPostLogs,
  normalizeTikTokAccount,
  saveTikTokAccounts,
} from "./tiktok-post-store.mjs";
import { assertStoryboardVideoCompatibility, resolveVideoConfig } from "../lib/pipeline/video-models.js";
import {
  EXTENSION_PROTOCOL_VERSION,
  EXPECTED_EXTENSION_VERSION,
  extensionCompatibility,
  extensionProfiles,
  closeReasonCategory,
  markExtensionHeartbeat,
  registerExtension,
  requireExactExtension,
  resolveExtension,
  touchExtension,
  unregisterExtension,
  waitForExtension,
} from "./extension-registry.mjs";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 8787;
const PORT_SCAN_SPAN = 10;
const requestedPort = Number(process.env.BLUE_VIRAL_BRIDGE_PORT || DEFAULT_PORT);
let activePort = requestedPort;
const MAX_BYTES = 12 * 1024 * 1024;
const MAX_TIKTOK_UPLOAD_BYTES = 512 * 1024 * 1024;
const ALLOWED_ACTIONS = new Set([
  "ping", "status", "ensureFlowTab", "harvestLabs", "mintCaptcha", "refreshCaptcha", "connectProvider", "generateGrok", "scanTikTokProfile", "publishTikTok",
]);
const ALLOWED_PROVIDERS = new Set(["google_flow", "grok", "tiktok"]);
const WEB_ORIGINS = new Set(["http://localhost:3000", "http://127.0.0.1:3000"]);
const MEDIA_DIR = path.resolve(process.env.BLUE_VIRAL_MEDIA_DIR || "runtime-results");

function isAllowedMediaOrigin(origin) {
  return WEB_ORIGINS.has(origin) || /^https:\/\/(?:[A-Za-z0-9-]+\.)*tiktok\.com$/i.test(origin);
}

let extensionInfo = null;
let lastStatus = null;
const extensionSockets = new Set();
const pending = new Map();
const heartbeatPending = new Map();
const HEARTBEAT_INTERVAL_MS = 15_000;
const HEARTBEAT_TIMEOUT_MS = 10_000;
const EXTENSION_RECONNECT_GRACE_MS = 45_000;
let characterGenerationActive = false;

async function nextQueueVideoContract() {
  const appBaseUrl = String(process.env.BLUE_VIRAL_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const response = await fetch(`${appBaseUrl}/api/queue/preflight`, {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
  });
  const envelope = await response.json().catch(() => null);
  if (!response.ok || envelope?.ok !== true) {
    const error = new Error(envelope?.error?.message || `Queue contract preflight failed (HTTP ${response.status})`);
    error.code = envelope?.error?.code || "QUEUE_PREFLIGHT_FAILED";
    error.action = envelope?.error?.code === "QUEUE_EMPTY" ? "add_queue_job" : "review_video_model";
    throw error;
  }
  return envelope.data?.contract || {};
}

function json(response, status, payload, origin = "") {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...(WEB_ORIGINS.has(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
  });
  response.end(JSON.stringify(payload));
}

async function body(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error("request too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function extensionUnavailableError() {
  const compatibility = extensionCompatibility();
  const error = new Error(compatibility.profiles.length
    ? `compatible Extension ${EXPECTED_EXTENSION_VERSION} is not connected`
    : "extension is not connected");
  error.code = "EXTENSION_DISCONNECTED";
  return error;
}

function dispatchCommand(socket, action, data, timeoutMs) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.reject(extensionUnavailableError());
  const jobId = `job-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  try {
    socket.send(JSON.stringify({
      v: EXTENSION_PROTOCOL_VERSION,
      type: "ext.command",
      jobId,
      data: { ...data, action },
    }));
  } catch {
    return Promise.reject(extensionUnavailableError());
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(jobId);
      const error = new Error("extension command timed out");
      error.code = "EXTENSION_COMMAND_TIMEOUT";
      reject(error);
    }, timeoutMs);
    pending.set(jobId, { resolve, reject, timer, socket });
  });
}

async function command(action, data = {}, timeoutMs = 10_000, installId = "", options = {}) {
  if (!ALLOWED_ACTIONS.has(action)) throw new Error("action is not allowed");
  if (["ensureFlowTab", "harvestLabs", "mintCaptcha", "refreshCaptcha", "connectProvider"].includes(action)
    && !ALLOWED_PROVIDERS.has(data.provider)) throw new Error("provider is not allowed");
  const graceMs = Math.max(1, Number(options.reconnectGraceMs || EXTENSION_RECONNECT_GRACE_MS));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const selected = await waitForExtension(installId, { timeoutMs: graceMs, signal: options.signal });
    try {
      return await dispatchCommand(selected.socket, action, data, timeoutMs);
    } catch (error) {
      if (error?.code !== "EXTENSION_DISCONNECTED" || attempt > 0 || options.signal?.aborted) throw error;
    }
  }
  throw extensionUnavailableError();
}

function sendBridgeHeartbeat(socket) {
  if (socket.readyState !== WebSocket.OPEN || [...heartbeatPending.values()].some((row) => row.socket === socket)) return;
  const jobId = `heartbeat-bridge-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  try {
    socket.send(JSON.stringify({
      v: EXTENSION_PROTOCOL_VERSION,
      type: "ext.ping",
      jobId,
      data: { sentAt: new Date().toISOString() },
    }));
  } catch {
    return;
  }
  const timer = setTimeout(() => {
    heartbeatPending.delete(jobId);
    try { socket.terminate(); } catch {}
  }, HEARTBEAT_TIMEOUT_MS);
  timer.unref?.();
  heartbeatPending.set(jobId, { socket, timer, sentAt: Date.now() });
}

const heartbeatTimer = setInterval(() => {
  for (const socket of extensionSockets) sendBridgeHeartbeat(socket);
}, HEARTBEAT_INTERVAL_MS);
heartbeatTimer.unref?.();

function characterExtensionCommand(action, data, timeoutMs, installId = "") {
  if (!resolveExtension(installId)) {
    throw new CharacterFlowError(
      "EXTENSION_NOT_CONNECTED",
      "Extension ยังไม่เชื่อมต่อ",
      { status: 503, stage: "extension.connect", retryable: true },
    );
  }
  if (!["ensureFlowTab", "mintCaptcha", "refreshCaptcha"].includes(action)) {
    throw new CharacterFlowError(
      "VALIDATION_ERROR",
      "Extension action ไม่ได้รับอนุญาตสำหรับ Character Generate",
      { status: 400, stage: "extension.command", retryable: false },
    );
  }
  return command(action, data, timeoutMs, installId);
}

function flowOnboardingExtensionCommand(action, data, timeoutMs, installId = "") {
  if (!resolveExtension(installId)) {
    throw new CharacterFlowError(
      "EXTENSION_NOT_CONNECTED",
      "Extension ยังไม่ได้เชื่อมต่อ",
      { status: 503, stage: "extension.connect", retryable: true },
    );
  }
  if (!["ensureFlowTab", "harvestLabs", "connectProvider"].includes(action)) {
    throw new CharacterFlowError(
      "VALIDATION_ERROR",
      "Extension action ไม่ได้รับอนุญาตสำหรับ Flow onboarding",
      { status: 400, stage: "extension.command", retryable: false },
    );
  }
  return command(action, data, timeoutMs, installId);
}

function activeExtensionInstallId() {
  return resolveExtension()?.meta?.installId || "";
}

function tikTokAccountPayload() {
  const profiles = extensionProfiles();
  const profileByInstallId = new Map(profiles.map((profile) => [profile.installId, profile]));
  const accounts = listTikTokAccounts().map((account) => {
    const profile = profileByInstallId.get(account.installId);
    return {
      ...account,
      profileLabel: profile?.profileLabel || account.profileLabel,
      connected: Boolean(profile?.connected && profile?.compatible),
      loginState: profile?.connected ? account.loginState : "offline",
      extensionVersion: profile?.version || null,
    };
  });
  return { accounts, profiles };
}

async function scanTikTokAccount(installId, { interactive = true } = {}) {
  const selected = resolveExtension(installId);
  if (!selected) throw new Error("Selected TikTok Extension/Profile is not connected");
  const result = await command("scanTikTokProfile", { interactive }, 45_000, installId, { reconnectGraceMs: 5_000 });
  const account = normalizeTikTokAccount({
    ...result,
    installId,
    profileLabel: selected.meta.profileLabel,
    connected: true,
  });
  if (!account) throw new Error("Selected TikTok profile returned an invalid identity");
  saveTikTokAccounts([account]);
  return account;
}

async function scanAllTikTokAccounts() {
  const profiles = extensionProfiles().filter((profile) => profile.connected && profile.compatible);
  const accounts = [];
  const errors = [];
  for (const profile of profiles) {
    try {
      accounts.push(await scanTikTokAccount(profile.installId, { interactive: true }));
    } catch (error) {
      errors.push({ installId: profile.installId, message: cleanError(error) });
    }
  }
  addTikTokPostLog(errors.length ? "warn" : "info", "account.scan", `Scanned ${accounts.length} TikTok profile(s)`, {
    connectedProfiles: profiles.length,
    errors: errors.map((row) => row.message).join(" | "),
  });
  return { ...tikTokAccountPayload(), errors };
}

async function liveProviderLoginState(provider, installId = activeExtensionInstallId()) {
  if (!installId) return "offline";
  try {
    const result = await command("status", {}, 5_000, installId, { reconnectGraceMs: 5_000 });
    const state = result?.providers?.[provider]?.loginState;
    return ["signed_in", "signed_out", "unknown"].includes(state) ? state : "unknown";
  } catch {
    return "unknown";
  }
}

async function currentFlowStatus(extensionConnected = extensionCompatibility().ok, installId = activeExtensionInstallId()) {
  const stored = await flowConnectionStatus({ extensionConnected, extensionInstallId: installId });
  if (!extensionConnected || !installId) return stored;
  const liveState = await liveProviderLoginState("google_flow", installId);
  if (liveState !== "signed_out") return stored;
  return {
    ...stored,
    state: "needs_login",
    sessionState: stored.accountCount > 0 ? "expired" : "login_required",
    authenticated: false,
    accountIdentifier: null,
  };
}

async function currentGrokStatus(extensionConnected = extensionCompatibility().ok, installId = activeExtensionInstallId()) {
  const stored = await grokSessionStatus({ extensionConnected, extensionInstallId: installId });
  if (!extensionConnected || !installId) return stored;
  const liveState = await liveProviderLoginState("grok", installId);
  if (liveState !== "signed_out") return stored;
  return {
    ...stored,
    authenticated: false,
    sessionState: stored.sessionState === "authenticated" ? "expired" : "login_required",
    accountIdentifier: null,
  };
}

async function connectCurrentFlowAccount(installId = activeExtensionInstallId(), { interactive = false } = {}) {
  if (!installId) {
    throw new CharacterFlowError(
      "EXTENSION_NOT_CONNECTED",
      `compatible Extension ${EXPECTED_EXTENSION_VERSION} is not connected`,
      { status: 503, stage: "extension.connect", retryable: true },
    );
  }
  if (!interactive) {
    await flowOnboardingExtensionCommand("ensureFlowTab", { provider: "google_flow" }, 45_000, installId);
  }
  return connectFlowAccount({
    extensionCommand: (action, data, timeoutMs) => flowOnboardingExtensionCommand(action, data, timeoutMs, installId),
    expectedInstallId: installId,
    captureAction: interactive ? "connectProvider" : "harvestLabs",
    captureData: { interactive },
  });
}

async function connectCurrentGrokSession(installId = activeExtensionInstallId(), { interactive = true } = {}) {
  if (!installId) {
    const error = new Error(`compatible Extension ${EXPECTED_EXTENSION_VERSION} is not connected`);
    error.code = "EXTENSION_NOT_CONNECTED";
    throw error;
  }
  const captured = await flowOnboardingExtensionCommand(
    "connectProvider",
    { provider: "grok", interactive },
    45_000,
    installId,
  );
  if (!captured?.ok || captured?.requiresLogin) {
    const error = new Error("Sign in to Grok in the opened Chrome tab, then retry.");
    error.code = "GROK_LOGIN_REQUIRED";
    throw error;
  }
  if (captured.installId !== installId) {
    const error = new Error("Selected Grok profile does not match the active Extension profile.");
    error.code = "GROK_PROFILE_MISMATCH";
    throw error;
  }
  return persistGrokSession({
    installId,
    cookieCapture: captured.cookie,
    accountIdentifier: captured.accountIdentifier || "",
  });
}

function safeProviderError(error, provider) {
  const code = typeof error?.code === "string" ? error.code : "PROVIDER_CONNECT_FAILED";
  const allowed = new Map([
    ["EXTENSION_NOT_CONNECTED", [503, "Extension is offline. Reload or reconnect it, then retry.", "reload_extension"]],
    ["GROK_LOGIN_REQUIRED", [409, "Sign in to Grok in the opened Chrome tab, then retry.", "complete_login"]],
    ["GROK_PROFILE_MISMATCH", [409, "The active Chrome profile does not match the selected provider profile.", "select_profile"]],
  ]);
  const [status, message, action] = allowed.get(code) || [502, `${provider} connection could not be refreshed.`, "retry_connect"];
  return { status, body: { ok: false, error: { code, message, stage: "provider.connect", retryable: status >= 500, action } } };
}

const flowAccountStatus = createFlowAccountStatusService({
  resolveConnection: async () => {
    const connected = extensionCompatibility().ok;
    if (!connected) return { connected: false, authenticated: false, sessionState: "offline" };
    const extensionInstallId = activeExtensionInstallId();
    const flow = await currentFlowStatus(true, extensionInstallId);
    if (flow.authenticated !== true) {
      return { connected: true, authenticated: false, sessionState: flow.sessionState || "login_required" };
    }
    return { connected: true, authenticated: true, sessionState: "authenticated", bindingKey: extensionInstallId };
  },
  resolveAccount: async (extensionInstallId) => (await selectFlowAccount({ extensionInstallId, advanceCursor: false })).account,
  refreshAccount: (extensionInstallId) => connectCurrentFlowAccount(extensionInstallId),
  lookupCredits: (account) => getFlowCredits(account),
});

async function selectRunnerFlowAccount(pinnedInstallId = "", signal) {
  const installId = pinnedInstallId || activeExtensionInstallId();
  if (!installId) throw new Error(`compatible Extension ${EXPECTED_EXTENSION_VERSION} is not connected`);
  try {
    const selected = await selectFlowAccount({ extensionInstallId: installId });
    if (!String(selected.account.flowCookie || "").trim().startsWith("[")) {
      await connectCurrentFlowAccount(installId);
      return (await selectFlowAccount({ extensionInstallId: installId })).account;
    }
    return selected.account;
  } catch (error) {
    const recoverableCodes = new Set([
      "FLOW_ACCOUNT_UNAVAILABLE",
      "FLOW_LOGIN_REQUIRED",
      "FLOW_SESSION_UNAVAILABLE",
    ]);
    if (!recoverableCodes.has(error?.code)) throw error;
    await waitForExtension(installId, { timeoutMs: EXTENSION_RECONNECT_GRACE_MS, signal });
    await connectCurrentFlowAccount(installId);
    const selected = await selectFlowAccount({ extensionInstallId: installId });
    return selected.account;
  }
}

async function ensureFreeFlowImageSession(installId, signal = AbortSignal.timeout(90_000)) {
  let account = await selectRunnerFlowAccount(installId, signal);
  try {
    await probeFlowSession(account, signal);
  } catch {
    await connectCurrentFlowAccount(installId);
    account = await selectRunnerFlowAccount(installId, signal);
    await probeFlowSession(account, signal);
  }
  return account;
}

const server = http.createServer(async (request, response) => {
  const origin = String(request.headers.origin || "");
  const url = new URL(request.url || "/", `http://${HOST}:${activePort}`);
  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      ...(WEB_ORIGINS.has(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
      "Access-Control-Allow-Headers": "Content-Type, X-File-Name",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    });
    return response.end();
  }
  if (request.method === "GET" && url.pathname === "/api/health") {
    return json(response, 200, {
      service: "blue-viral",
      protocolVersion: EXTENSION_PROTOCOL_VERSION,
      status: "ok",
      port: activePort,
      extensionConnected: extensionCompatibility().ok,
      extensionVersion: EXPECTED_EXTENSION_VERSION,
    }, origin);
  }
  if (request.method === "GET" && url.pathname.startsWith("/media/")) {
    const name = decodeURIComponent(url.pathname.slice("/media/".length));
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) return json(response, 400, { ok: false, error: "invalid media name" }, origin);
    const filePath = path.join(MEDIA_DIR, name);
    try {
      const stat = fs.statSync(filePath);
      const extension = path.extname(name).toLowerCase();
      const contentType = extension === ".png" ? "image/png" : extension === ".jpg" || extension === ".jpeg" ? "image/jpeg" : extension === ".webp" ? "image/webp" : "video/mp4";
      const common = {
        "Content-Type": contentType,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
        ...(isAllowedMediaOrigin(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
      };
      const range = request.headers.range;
      if (range) {
        const [startText, endText] = range.replace(/bytes=/, "").split("-");
        const start = Number(startText);
        const end = endText ? Number(endText) : Math.min(start + 1024 * 1024 - 1, stat.size - 1);
        if (!Number.isFinite(start) || start < 0 || end >= stat.size || end < start) {
          response.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
          return response.end();
        }
        response.writeHead(206, { ...common, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1 });
        return fs.createReadStream(filePath, { start, end }).pipe(response);
      }
      response.writeHead(200, { ...common, "Content-Length": stat.size });
      return fs.createReadStream(filePath).pipe(response);
    } catch {
      return json(response, 404, { ok: false, error: "media not found" }, origin);
    }
  }
  if (request.method === "GET" && url.pathname === "/api/extension/status") {
    const compatibility = extensionCompatibility();
    const bridgeConnected = compatibility.ok;
    const flow = await currentFlowStatus(bridgeConnected, activeExtensionInstallId());
    return json(response, 200, {
      ok: true,
      connected: bridgeConnected,
      bridge: { state: bridgeConnected ? "connected" : "offline", connected: bridgeConnected },
      flow,
      extension: extensionInfo,
      status: lastStatus,
      runners: projectRunnerStatus(),
      compatibility,
      profiles: extensionProfiles(),
    }, origin);
  }
  if (request.method === "GET" && url.pathname === "/api/flow/status") {
    const bridgeConnected = extensionCompatibility().ok;
    const flow = await currentFlowStatus(bridgeConnected, activeExtensionInstallId());
    return json(response, 200, {
      ok: true,
      bridge: { state: bridgeConnected ? "connected" : "offline", connected: bridgeConnected },
      flow,
    }, origin);
  }
  if (request.method === "GET" && url.pathname === "/api/tiktok/post-web/status") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    const compatibility = extensionCompatibility();
    const loginState = compatibility.ok
      ? await liveProviderLoginState("tiktok", activeExtensionInstallId())
      : "offline";
    return json(response, 200, {
      ok: true,
      data: {
        bridgeConnected: compatibility.ok,
        extensionVersion: compatibility.active?.version || null,
        profileLabel: compatibility.active?.profileLabel || null,
        loginState,
        ready: compatibility.ok && loginState === "signed_in",
      },
    }, origin);
  }
  if (request.method === "GET" && url.pathname === "/api/tiktok/accounts") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    try {
      const data = url.searchParams.get("refresh") === "1"
        ? await scanAllTikTokAccounts()
        : tikTokAccountPayload();
      return json(response, 200, { ok: true, data }, origin);
    } catch (error) {
      addTikTokPostLog("error", "account.scan", "TikTok account scan failed", { error: cleanError(error) });
      return json(response, 503, { ok: false, error: cleanError(error), data: tikTokAccountPayload() }, origin);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/tiktok/accounts/profile") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    try {
      const input = await body(request);
      const installId = String(input.installId || "").trim();
      if (!installId) throw new Error("TikTok account installId is required");
      const account = await scanTikTokAccount(installId, { interactive: true });
      addTikTokPostLog("info", "account.refresh", "Refreshed selected TikTok profile", {
        installId,
        account: account.uniqueId ? `@${account.uniqueId}` : account.profileLabel,
      });
      return json(response, 200, { ok: true, data: { account, ...tikTokAccountPayload() } }, origin);
    } catch (error) {
      addTikTokPostLog("error", "account.refresh", "TikTok profile refresh failed", { error: cleanError(error) });
      return json(response, 409, { ok: false, error: cleanError(error) }, origin);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/tiktok/accounts/delete") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    try {
      const input = await body(request);
      const data = deleteTikTokAccount(input.account || input);
      addTikTokPostLog("info", "account.delete", "Removed TikTok account from local cache", { installId: data.installId });
      return json(response, 200, { ok: true, data: { ...data, ...tikTokAccountPayload() } }, origin);
    } catch (error) {
      return json(response, 400, { ok: false, error: cleanError(error) }, origin);
    }
  }
  if (request.method === "GET" && url.pathname === "/api/tiktok/post-web/logs") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    return json(response, 200, { ok: true, data: { logs: listTikTokPostLogs(url.searchParams.get("limit")) } }, origin);
  }
  if (request.method === "POST" && url.pathname === "/api/tiktok/upload") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    try {
      const contentType = String(request.headers["content-type"] || "").split(";", 1)[0].trim().toLowerCase();
      const extensionByType = new Map([
        ["video/mp4", ".mp4"], ["video/webm", ".webm"], ["video/quicktime", ".mov"],
        ["video/x-m4v", ".m4v"], ["application/octet-stream", ".mp4"],
      ]);
      if (!extensionByType.has(contentType)) throw new Error("unsupported video content type");
      const declaredSize = Number(request.headers["content-length"] || 0);
      if (declaredSize > MAX_TIKTOK_UPLOAD_BYTES) throw new Error("video file is too large");
      const rawName = decodeURIComponent(String(request.headers["x-file-name"] || "video"));
      const baseName = path.basename(rawName).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "video";
      const requestedExtension = path.extname(baseName).toLowerCase();
      const extension = [".mp4", ".webm", ".mov", ".m4v"].includes(requestedExtension)
        ? requestedExtension
        : extensionByType.get(contentType);
      const stem = path.basename(baseName, requestedExtension).slice(0, 60) || "video";
      const filename = `tiktok-upload-${Date.now()}-${Math.random().toString(16).slice(2, 10)}-${stem}${extension}`;
      const finalPath = path.join(MEDIA_DIR, filename);
      const temporaryPath = `${finalPath}.part`;
      let size = 0;
      let descriptor = null;
      fs.mkdirSync(MEDIA_DIR, { recursive: true });
      try {
        descriptor = fs.openSync(temporaryPath, "wx", 0o600);
        for await (const chunk of request) {
          size += chunk.length;
          if (size > MAX_TIKTOK_UPLOAD_BYTES) throw new Error("video file is too large");
          fs.writeSync(descriptor, chunk);
        }
        if (!size) throw new Error("video file is empty");
        fs.closeSync(descriptor);
        descriptor = null;
        fs.renameSync(temporaryPath, finalPath);
      } catch (error) {
        if (descriptor !== null) fs.closeSync(descriptor);
        try { fs.unlinkSync(temporaryPath); } catch {}
        throw error;
      }
      return json(response, 201, {
        ok: true,
        data: {
          filename,
          size,
          mediaUrl: `http://${HOST}:${activePort}/media/${encodeURIComponent(filename)}`,
        },
      }, origin);
    } catch (error) {
      return json(response, 400, { ok: false, error: cleanError(error) }, origin);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/tiktok/post-web/publish") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    try {
      const input = await body(request);
      const finalize = String(input.finalize || "prepare");
      if (!["prepare", "post", "schedule"].includes(finalize)) throw new Error("invalid TikTok finalize mode");
      const mediaUrl = new URL(String(input.mediaUrl || ""));
      if (!(["127.0.0.1", "localhost"].includes(mediaUrl.hostname)
        && mediaUrl.port === String(activePort)
        && mediaUrl.pathname.startsWith("/media/"))) {
        throw new Error("TikTok media must come from the active local Bridge");
      }
      const caption = String(input.caption || "").trim();
      if (caption.length > 2_200) throw new Error("TikTok caption is longer than 2,200 characters");
      const hashtags = Array.isArray(input.hashtags)
        ? input.hashtags.map((value) => String(value).replace(/^#/, "").trim()).filter(Boolean).slice(0, 30)
        : [];
      const scheduleAt = String(input.scheduleAt || "");
      if (finalize === "schedule") {
        const time = Date.parse(scheduleAt);
        if (!Number.isFinite(time) || time < Date.now() + 20 * 60 * 1000 || time > Date.now() + 10 * 24 * 60 * 60 * 1000) {
          throw new Error("TikTok schedule must be 20 minutes to 10 days from now");
        }
      }
      requireExactExtension(extensionCompatibility());
      const account = normalizeTikTokAccount(input.account);
      if (!account) throw new Error("Select a TikTok account before running the Queue");
      const installId = account.installId;
      if (!resolveExtension(installId)) throw new Error(`Selected TikTok profile is not connected (${account.profileLabel})`);
      const liveAccount = await scanTikTokAccount(installId, { interactive: true });
      if (account.uniqueId && liveAccount.uniqueId !== account.uniqueId) {
        throw new Error(`TikTok account mismatch: Queue is locked to @${account.uniqueId}, but this profile is ${liveAccount.uniqueId ? `@${liveAccount.uniqueId}` : "unidentified"}`);
      }
      const loginState = await liveProviderLoginState("tiktok", installId);
      if (loginState !== "signed_in" || liveAccount.loginState !== "signed_in") {
        throw new Error("TikTok is not signed in on the selected Extension/Profile");
      }
      const settings = {
        aiLabel: Boolean(input.settings?.aiLabel),
        disclose: Boolean(input.settings?.disclose),
        yourBrand: Boolean(input.settings?.yourBrand),
        brandedContent: Boolean(input.settings?.brandedContent),
      };
      if (settings.disclose && !settings.yourBrand && !settings.brandedContent) {
        throw new Error("Content disclosure requires Your brand or Branded content");
      }
      addTikTokPostLog("info", "queue.dispatch", "Dispatching TikTok job to locked Extension/Profile", {
        jobId: input.jobId,
        installId,
        account: account.uniqueId ? `@${account.uniqueId}` : account.profileLabel,
        finalize,
        basket: "disabled",
      });
      const data = await command("publishTikTok", {
        mediaUrl: mediaUrl.href,
        caption,
        hashtags,
        finalize,
        scheduleAt,
        settings,
        basketDisabled: true,
      }, 6 * 60 * 1000, installId);
      addTikTokPostLog("info", "queue.complete", "TikTok job finished", {
        jobId: input.jobId,
        installId,
        account: account.uniqueId ? `@${account.uniqueId}` : account.profileLabel,
        steps: Array.isArray(data?.steps) ? data.steps.join(", ") : "",
        note: data?.note,
      });
      return json(response, 200, { ok: true, data }, origin);
    } catch (error) {
      addTikTokPostLog("error", "queue.failed", "TikTok job failed", { error: cleanError(error) });
      return json(response, 409, { ok: false, error: cleanError(error) }, origin);
    }
  }
  if (request.method === "GET" && url.pathname === "/api/flow/account-status") {
    if (!WEB_ORIGINS.has(origin)) {
      return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    }
    const force = url.searchParams.get("refresh") === "1";
    return json(response, 200, { ok: true, data: await flowAccountStatus.get({ force }) }, origin);
  }
  if (request.method === "POST" && url.pathname === "/api/flow/connect") {
    if (!WEB_ORIGINS.has(origin) && !isAllowedExtensionOrigin(origin)) {
      return json(response, 403, {
        ok: false,
        error: {
          code: "ORIGIN_NOT_ALLOWED",
          message: "origin is not allowed",
          stage: "request",
          retryable: false,
        },
      }, origin);
    }
    try {
      const input = await body(request);
      await connectCurrentFlowAccount(activeExtensionInstallId(), { interactive: input.interactive !== false });
      flowAccountStatus.invalidate();
      const accountStatus = await flowAccountStatus.get({ force: true });
      const flow = await currentFlowStatus(true, activeExtensionInstallId());
      return json(response, 200, { ok: true, flow, accountStatus }, origin);
    } catch (error) {
      const failure = publicCharacterFlowError(error);
      const actionByCode = {
        EXTENSION_NOT_CONNECTED: "reload_extension",
        FLOW_LOGIN_REQUIRED: "complete_login",
        FLOW_PROFILE_MISMATCH: "select_profile",
        FLOW_SESSION_UNAVAILABLE: "retry_connect",
      };
      if (failure.body?.error) {
        failure.body.error.action = actionByCode[failure.body.error.code] || "retry_connect";
      }
      const flow = await currentFlowStatus(extensionCompatibility().ok, activeExtensionInstallId());
      return json(response, failure.status, { ...failure.body, flow }, origin);
    }
  }
  if (request.method === "GET" && url.pathname === "/api/grok/status") {
    if (!WEB_ORIGINS.has(origin) && !isAllowedExtensionOrigin(origin)) {
      return json(response, 403, { ok: false, error: { code: "ORIGIN_NOT_ALLOWED", message: "origin is not allowed", stage: "request", retryable: false } }, origin);
    }
    const data = await currentGrokStatus(extensionCompatibility().ok, activeExtensionInstallId());
    return json(response, 200, { ok: true, data }, origin);
  }
  if (request.method === "POST" && url.pathname === "/api/grok/connect") {
    if (!WEB_ORIGINS.has(origin) && !isAllowedExtensionOrigin(origin)) {
      return json(response, 403, { ok: false, error: { code: "ORIGIN_NOT_ALLOWED", message: "origin is not allowed", stage: "request", retryable: false } }, origin);
    }
    try {
      const input = await body(request);
      const data = await connectCurrentGrokSession(activeExtensionInstallId(), { interactive: input.interactive !== false });
      return json(response, 200, { ok: true, data }, origin);
    } catch (error) {
      const failure = safeProviderError(error, "Grok");
      const data = await currentGrokStatus(extensionCompatibility().ok, activeExtensionInstallId());
      return json(response, failure.status, { ...failure.body, data }, origin);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/extension/command") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    try {
      const input = await body(request);
      return json(response, 200, { ok: true, data: await command(input.action, input) }, origin);
    } catch (error) {
      return json(response, 400, { ok: false, error: error instanceof Error ? error.message : "command failed" }, origin);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/flow/generate") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    const controller = new AbortController();
    response.on("close", () => { if (!response.writableEnded) controller.abort(); });
    try {
      const input = await body(request);
      const data = await generateFlowMedia(input, {
        extensionCommand: command, signal: controller.signal, mediaDir: MEDIA_DIR,
        mediaBaseUrl: `http://${HOST}:${activePort}`,
        accountProvider: selectRunnerFlowAccount,
        refreshAccount: connectCurrentFlowAccount,
      });
      flowAccountStatus.invalidate();
      return json(response, 200, { ok: true, data }, origin);
    } catch (error) {
      return json(response, 502, { ok: false, error: cleanError(error) }, origin);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/runner/preflight") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    try {
      const compatibility = requireExactExtension(extensionCompatibility());
      const contract = await nextQueueVideoContract();
      const installId = compatibility.active?.installId || "";
      if (contract.provider === "grok") {
        const grok = await currentGrokStatus(true, installId);
        if (!grok.authenticated || grok.generationEnabled !== true) {
          const error = new Error("Grok is not connected in the active Extension profile");
          error.code = "GROK_LOGIN_REQUIRED";
          error.action = "connect_grok";
          throw error;
        }
        const usesFreeFlowImage = contract.grokImageProvider === "google-flow";
        if (usesFreeFlowImage) await ensureFreeFlowImageSession(installId);
        return json(response, 200, { ok: true, data: {
          ready: true,
          authenticated: true,
          provider: "grok",
          grok,
          imageGeneration: { provider: usesFreeFlowImage ? "google-flow" : "grok", free: usesFreeFlowImage },
          profile: { installId, label: compatibility.active?.profileLabel || "Grok profile" },
          protocolVersion: EXTENSION_PROTOCOL_VERSION,
          extensionVersion: EXPECTED_EXTENSION_VERSION,
          video: contract,
        } }, origin);
      }
      const video = resolveVideoConfig(contract);
      assertStoryboardVideoCompatibility(video);
      const readiness = await ensureRunnerSessionReady({
        installId,
        status: () => flowConnectionStatus({ extensionConnected: true, extensionInstallId: installId }),
        select: async () => (await selectFlowAccount({ extensionInstallId: installId })).account,
        refresh: async () => {
          await waitForExtension(installId, { timeoutMs: EXTENSION_RECONNECT_GRACE_MS });
          return connectCurrentFlowAccount(installId);
        },
        probe: (account) => probeFlowSession(account),
        credits: (account) => flowAccountStatus.get({
          force: true,
          failClosed: true,
          expectedBindingKey: installId,
          expectedAccountIdentity: account.id || account.email,
        }),
      });
      const account = readiness.account;
      return json(response, 200, { ok: true, data: {
        ready: true,
        authenticated: true,
        refreshed: readiness.refreshed,
        flow: readiness.flow,
        credits: {
          remainingCredits: readiness.creditStatus.remainingCredits,
          checkedAt: readiness.creditStatus.checkedAt,
          freshness: readiness.creditStatus.freshness,
        },
        profile: { installId: account.installId, label: compatibility.active?.profileLabel || "Flow profile" },
        protocolVersion: EXTENSION_PROTOCOL_VERSION,
        extensionVersion: EXPECTED_EXTENSION_VERSION,
        video,
      } }, origin);
    } catch (error) {
      return json(response, 409, {
        ok: false,
        data: {
          ready: false,
          authenticated: false,
          code: error?.code || "RUNNER_PREFLIGHT_FAILED",
          action: error?.action || "reconnect_flow",
        },
        error: cleanError(error),
      }, origin);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/runner/start") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    try {
      const input = await body(request);
      if (input.provider === "grok") {
        const pinnedInstallId = activeExtensionInstallId();
        const grokImageProvider = input.grokImageProvider === "google-flow" ? "google-flow" : "grok";
        const grok = await currentGrokStatus(true, pinnedInstallId);
        if (!pinnedInstallId || !grok.authenticated || grok.generationEnabled !== true) {
          throw Object.assign(new Error("Grok is not connected in the active Extension profile"), { code: "GROK_LOGIN_REQUIRED" });
        }
        if (grokImageProvider === "google-flow") await ensureFreeFlowImageSession(pinnedInstallId);
        const runner = startProjectRunner(input.queueItemId, {
          extensionCommand: command,
          extensionInstallId: pinnedInstallId,
          grokSessionProvider: grokSessionCredentials,
          accountProvider: grokImageProvider === "google-flow"
            ? (signal) => selectRunnerFlowAccount(pinnedInstallId, signal)
            : undefined,
          refreshAccount: grokImageProvider === "google-flow"
            ? () => connectCurrentFlowAccount(pinnedInstallId)
            : undefined,
          onGenerationTerminal: grokImageProvider === "google-flow"
            ? async () => flowAccountStatus.invalidate(pinnedInstallId)
            : undefined,
          mediaDir: MEDIA_DIR,
          mediaBaseUrl: `http://${HOST}:${activePort}`,
          appBaseUrl: String(process.env.BLUE_VIRAL_APP_URL || "http://localhost:3000").replace(/\/$/, ""),
        });
        return json(response, 202, { ok: true, data: { runner } }, origin);
      }
      const pinnedAccount = await selectRunnerFlowAccount();
      const pinnedInstallId = pinnedAccount.installId;
      await flowAccountStatus.get({
        force: true,
        failClosed: true,
        expectedBindingKey: pinnedInstallId,
        expectedAccountIdentity: pinnedAccount.id || pinnedAccount.email,
      });
      const runner = startProjectRunner(input.queueItemId, {
        extensionCommand: command, mediaDir: MEDIA_DIR, mediaBaseUrl: `http://${HOST}:${activePort}`,
        accountProvider: (signal) => selectRunnerFlowAccount(pinnedInstallId, signal),
        refreshAccount: () => connectCurrentFlowAccount(pinnedInstallId),
        appBaseUrl: String(process.env.BLUE_VIRAL_APP_URL || "http://localhost:3000").replace(/\/$/, ""),
        onGenerationTerminal: async () => {
          flowAccountStatus.invalidate(pinnedInstallId);
          await flowAccountStatus.get({ force: true });
        },
      });
      return json(response, 202, { ok: true, data: { runner } }, origin);
    } catch (error) {
      return json(response, 409, { ok: false, error: cleanError(error) }, origin);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/runner/stop") {
    if (!WEB_ORIGINS.has(origin)) return json(response, 403, { ok: false, error: "origin is not allowed" }, origin);
    try {
      const input = await body(request);
      return json(response, 200, { ok: true, data: { runner: stopProjectRunner(input.queueItemId) } }, origin);
    } catch (error) {
      return json(response, 409, { ok: false, error: cleanError(error) }, origin);
    }
  }
  if (request.method === "POST" && url.pathname === "/api/character/generate") {
    if (!WEB_ORIGINS.has(origin)) {
      return json(response, 403, {
        ok: false,
        error: {
          code: "ORIGIN_NOT_ALLOWED",
          message: "origin is not allowed",
          stage: "request",
          retryable: false,
        },
      }, origin);
    }
    if (characterGenerationActive) {
      return json(response, 409, {
        ok: false,
        error: {
          code: "GENERATION_IN_PROGRESS",
          message: "กำลังสร้างตัวละครอยู่ กรุณารอให้งานปัจจุบันเสร็จก่อน",
          stage: "request",
          retryable: true,
        },
      }, origin);
    }
    characterGenerationActive = true;
    try {
      const input = await body(request);
      const data = await runCharacterGenerate(input, {
        extensionCommand: characterExtensionCommand,
        refreshFlowSession: connectCurrentFlowAccount,
        extensionInstallId: activeExtensionInstallId(),
        mediaDir: MEDIA_DIR,
        mediaBaseUrl: `http://${HOST}:${activePort}`,
      });
      flowAccountStatus.invalidate();
      return json(response, 200, { ok: true, data }, origin);
    } catch (error) {
      const failure = publicCharacterFlowError(error);
      return json(response, failure.status, failure.body, origin);
    } finally {
      characterGenerationActive = false;
    }
  }
  return json(response, 404, { ok: false, error: "not found" }, origin);
});

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_BYTES });
server.on("upgrade", (request, socket, head) => {
  const origin = String(request.headers.origin || "");
  if (request.url !== "/ws/extension" || !isAllowedExtensionOrigin(origin)) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, request));
});

wss.on("connection", (socket) => {
  extensionSockets.add(socket);
  socket.on("message", (raw, binary) => {
    if (binary || raw.length > MAX_BYTES) return;
    try {
      const message = JSON.parse(raw.toString("utf8"));
      if (message?.v !== EXTENSION_PROTOCOL_VERSION || typeof message?.type !== "string") return;
      if (message.type === "ext.hello") {
        socket.blueViralInfo = message.data || null;
        const meta = registerExtension(socket, socket.blueViralInfo);
        if (meta.compatible) {
          extensionInfo = socket.blueViralInfo;
          lastStatus = socket.blueViralStatus || null;
        }
        sendBridgeHeartbeat(socket);
      }
      if (message.type === "ext.ping") {
        touchExtension(socket);
        socket.send(JSON.stringify({
          v: EXTENSION_PROTOCOL_VERSION,
          type: "ext.pong",
          jobId: message.jobId || null,
          data: { receivedAt: new Date().toISOString() },
        }));
      }
      if (message.type === "ext.pong" && message.jobId && heartbeatPending.has(message.jobId)) {
        const heartbeat = heartbeatPending.get(message.jobId);
        heartbeatPending.delete(message.jobId);
        clearTimeout(heartbeat.timer);
        markExtensionHeartbeat(socket, "bridge");
      }
      if (message.type === "ext.status") {
        touchExtension(socket);
        socket.blueViralStatus = message.data || null;
        if (resolveExtension()?.socket === socket) lastStatus = socket.blueViralStatus;
      }
      if (message.jobId && pending.has(message.jobId) && ["ext.result", "ext.error"].includes(message.type)) {
        const job = pending.get(message.jobId);
        pending.delete(message.jobId);
        clearTimeout(job.timer);
        if (message.type === "ext.error") job.reject(new Error(message.data?.message || "extension error"));
        else job.resolve(message.data || {});
      }
    } catch {
      // Invalid messages are intentionally ignored. Never log provider page data.
    }
  });
  socket.on("close", (code) => {
    extensionSockets.delete(socket);
    unregisterExtension(socket, { code, category: closeReasonCategory(code) });
    for (const [jobId, heartbeat] of heartbeatPending) {
      if (heartbeat.socket !== socket) continue;
      heartbeatPending.delete(jobId);
      clearTimeout(heartbeat.timer);
    }
    for (const [jobId, job] of pending) {
      if (job.socket !== socket) continue;
      pending.delete(jobId);
      clearTimeout(job.timer);
      const error = new Error("extension disconnected while the command was running");
      error.code = "EXTENSION_DISCONNECTED";
      job.reject(error);
    }
    const replacement = resolveExtension();
    extensionInfo = replacement?.socket?.blueViralInfo || null;
    lastStatus = replacement?.socket?.blueViralStatus || null;
  });
});

function listenBridge() {
  server.once("error", (error) => {
    const canScan =
      error?.code === "EADDRINUSE"
      && !process.env.BLUE_VIRAL_BRIDGE_PORT
      && activePort < DEFAULT_PORT + PORT_SCAN_SPAN;
    if (!canScan) throw error;
    activePort += 1;
    listenBridge();
  });
  server.listen(activePort, HOST, () => {
    process.stdout.write(`Blue Viral Bridge ready at http://${HOST}:${activePort}\n`);
  });
}

listenBridge();
