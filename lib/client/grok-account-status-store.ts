"use client";

import { useSyncExternalStore } from "react";
import { localBridgeFetch } from "./local-bridge";
import { normalizeGrokAccountStatus } from "./grok-account-status.mjs";

export type GrokAccountStatusSnapshot = {
  state: "checking" | "ready";
  connected: boolean;
  authenticated: boolean;
  sessionState: "authenticated" | "login_required" | "expired" | "offline" | "unsupported" | "unavailable";
  accountIdentifier: string | null;
  generationEnabled: false;
  checkedAt: string | null;
};

const INITIAL = normalizeGrokAccountStatus(null, "checking") as GrokAccountStatusSnapshot;
let snapshot = INITIAL;
let timer: ReturnType<typeof setInterval> | null = null;
let requestInFlight = false;
const listeners = new Set<() => void>();

function publish(next: GrokAccountStatusSnapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

export async function refreshGrokAccountStatus(event?: Event, forceRefresh = false) {
  if (requestInFlight) return;
  requestInFlight = true;
  try {
    const force = forceRefresh || event?.type === "focus" || event?.type === "visibilitychange";
    const response = await localBridgeFetch(`/api/grok/status${force ? "?refresh=1" : ""}`, { cache: "no-store" });
    if (response.status === 404) {
      publish(normalizeGrokAccountStatus({ connected: false, authenticated: false, sessionState: "unsupported" }) as GrokAccountStatusSnapshot);
      return;
    }
    if (!response.ok) throw new Error("Grok account status unavailable");
    const payload = await response.json() as { ok?: boolean; data?: unknown };
    if (payload.ok !== true || !payload.data) throw new Error("Grok account status unavailable");
    publish(normalizeGrokAccountStatus(payload.data) as GrokAccountStatusSnapshot);
  } catch {
    publish(normalizeGrokAccountStatus({ connected: false, authenticated: false, sessionState: "offline" }) as GrokAccountStatusSnapshot);
  } finally {
    requestInFlight = false;
  }
}

export async function connectGrokProvider() {
  const response = await localBridgeFetch("/api/grok/connect", {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ interactive: true }),
  });
  const payload = await response.json().catch(() => null) as { ok?: boolean; error?: { code?: string } } | null;
  if (!response.ok || payload?.ok !== true) {
    const code = typeof payload?.error?.code === "string" ? payload.error.code : "";
    if (code === "EXTENSION_NOT_CONNECTED") throw new Error("Extension is offline. Reconnect it, then try again.");
    if (code === "GROK_LOGIN_REQUIRED") throw new Error("Grok is open. Sign in, then select Refresh.");
    if (code === "GROK_PROFILE_MISMATCH") throw new Error("Use the Chrome profile selected for Blue Viral, then try again.");
    throw new Error("Grok could not be opened through the Extension. Try again.");
  }
  await refreshGrokAccountStatus(undefined, true);
}

function refreshWhenVisible(event: Event) {
  if (document.visibilityState === "visible") void refreshGrokAccountStatus(event, true);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    void refreshGrokAccountStatus();
    timer = setInterval(() => void refreshGrokAccountStatus(), 30_000);
    window.addEventListener("focus", refreshGrokAccountStatus);
    document.addEventListener("visibilitychange", refreshWhenVisible);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (timer) clearInterval(timer);
      timer = null;
      window.removeEventListener("focus", refreshGrokAccountStatus);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    }
  };
}

export function useGrokAccountStatus() {
  return useSyncExternalStore(subscribe, () => snapshot, () => INITIAL);
}
