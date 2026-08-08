"use client";

import { useSyncExternalStore } from "react";
import { localBridgeFetch } from "./local-bridge";

export type ExtensionConnectionSnapshot = {
  state: "loading" | "connected" | "offline";
  connected: boolean;
};

const INITIAL_SNAPSHOT: ExtensionConnectionSnapshot = {
  state: "loading",
  connected: false,
};

let snapshot = INITIAL_SNAPSHOT;
let timer: ReturnType<typeof setInterval> | null = null;
let requestInFlight = false;
const listeners = new Set<() => void>();

function publish(next: ExtensionConnectionSnapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

async function refreshExtensionStatus() {
  if (requestInFlight) return;
  requestInFlight = true;
  try {
    const response = await localBridgeFetch("/api/extension/status", {
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Extension status unavailable");
    const payload = await response.json() as {
      ok?: boolean;
      connected?: boolean;
      data?: {
        connected?: boolean;
      };
    };
    const data = payload.data ?? payload;
    const connected = payload.ok === true && data.connected === true;
    publish({
      state: connected ? "connected" : "offline",
      connected,
    });
  } catch {
    publish({ state: "offline", connected: false });
  } finally {
    requestInFlight = false;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    void refreshExtensionStatus();
    timer = setInterval(() => void refreshExtensionStatus(), 2_500);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export function useExtensionBridgeStatus() {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => INITIAL_SNAPSHOT,
  );
}
