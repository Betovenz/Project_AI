import crypto from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hardenSecretFile, protectSecret, unprotectSecret } from "./os-secret-store.mjs";

const PROVIDER = "grok";
const ALLOWED_COOKIE_NAMES = new Set(["sso", "sso-rw"]);
const SESSION_REFRESH_MS = 30 * 60 * 1000;

function storePath() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.resolve(process.env.BLUE_VIRAL_PROVIDER_SESSIONS_FILE
    || path.join(localAppData, "Blue Viral", "provider-sessions.json"));
}

function cleanString(value, max = 200) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) : "";
}

function parseGrokCapture(value) {
  let source;
  try { source = JSON.parse(value); } catch { source = null; }
  if (!Array.isArray(source)) return [];
  return source.filter((row) => {
    const domain = cleanString(row?.domain).replace(/^\./, "").toLowerCase();
    return ALLOWED_COOKIE_NAMES.has(row?.name)
      && domain === "grok.com"
      && cleanString(row?.value, 16_384);
  }).map((row) => ({
    name: row.name,
    value: cleanString(row.value, 16_384),
    domain: ".grok.com",
    path: cleanString(row.path, 256) || "/",
    secure: row.secure !== false,
    httpOnly: row.httpOnly === true,
    expirationDate: Number.isFinite(Number(row.expirationDate)) ? Number(row.expirationDate) : null,
  }));
}

async function readDocument() {
  try {
    const value = JSON.parse(await readFile(storePath(), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : { sessions: {} };
  } catch {
    return { sessions: {} };
  }
}

async function writeDocument(document) {
  const filename = storePath();
  const temp = `${filename}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await mkdir(path.dirname(filename), { recursive: true });
  await writeFile(temp, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, filename);
  await hardenSecretFile(filename);
}

export async function persistGrokSession({ installId, cookieCapture, accountIdentifier = "", now = Date.now() } = {}) {
  const bindingKey = cleanString(installId, 128);
  const cookies = parseGrokCapture(cookieCapture);
  if (!bindingKey || !cookies.length) {
    const error = new Error("Grok login was not detected in the selected Chrome profile.");
    error.code = "GROK_LOGIN_REQUIRED";
    throw error;
  }
  const cookieExpires = cookies
    .map((row) => row.expirationDate ? row.expirationDate * 1000 : Number.NaN)
    .filter(Number.isFinite);
  const expiresAt = cookieExpires.length ? Math.min(...cookieExpires) : now + SESSION_REFRESH_MS;
  const document = await readDocument();
  const protectedCapture = await protectSecret(JSON.stringify(cookies));
  const sessionId = crypto.createHash("sha256").update(`${PROVIDER}:${bindingKey}`).digest("hex").slice(0, 24);
  document.sessions = document.sessions && typeof document.sessions === "object" ? document.sessions : {};
  document.sessions[bindingKey] = {
    provider: PROVIDER,
    sessionId,
    accountIdentifier: cleanString(accountIdentifier) || null,
    cookieProtected: protectedCapture,
    capturedAt: new Date(now).toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
  };
  await writeDocument(document);
  return safeGrokStatus({ connected: true, row: document.sessions[bindingKey], now });
}

export async function grokSessionStatus({ extensionConnected = false, extensionInstallId = "", now = Date.now() } = {}) {
  if (!extensionConnected) return safeGrokStatus({ connected: false, now });
  const bindingKey = cleanString(extensionInstallId, 128);
  if (!bindingKey) return safeGrokStatus({ connected: true, now });
  const document = await readDocument();
  const row = document.sessions?.[bindingKey];
  return safeGrokStatus({ connected: true, row, now });
}

export async function grokSessionCredentials(extensionInstallId = "", now = Date.now()) {
  const bindingKey = cleanString(extensionInstallId, 128);
  if (!bindingKey) throw Object.assign(new Error("Grok Extension profile is not selected."), { code: "GROK_PROFILE_REQUIRED" });
  const document = await readDocument();
  const row = document.sessions?.[bindingKey];
  const expiresAt = Date.parse(row?.expiresAt || "");
  if (!row?.cookieProtected || (Number.isFinite(expiresAt) && expiresAt <= now)) {
    throw Object.assign(new Error("Grok session is missing or expired; reconnect Grok."), { code: "GROK_LOGIN_REQUIRED" });
  }
  const cookies = parseGrokCapture(await unprotectSecret(row.cookieProtected));
  if (!cookies.length) throw Object.assign(new Error("Grok session contains no usable cookies."), { code: "GROK_LOGIN_REQUIRED" });
  return {
    installId: bindingKey,
    sessionId: cleanString(row.sessionId),
    cookieHeader: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; "),
  };
}

function safeGrokStatus({ connected, row = null, now }) {
  const expiresAt = Date.parse(row?.expiresAt || "");
  const expired = Boolean(row) && Number.isFinite(expiresAt) && expiresAt <= now;
  const authenticated = Boolean(connected && row && !expired);
  return {
    provider: PROVIDER,
    connected: Boolean(connected),
    authenticated,
    sessionState: !connected ? "offline" : !row ? "login_required" : expired ? "expired" : "authenticated",
    accountIdentifier: authenticated ? cleanString(row.accountIdentifier) || null : null,
    generationEnabled: authenticated,
    checkedAt: new Date(now).toISOString(),
  };
}
