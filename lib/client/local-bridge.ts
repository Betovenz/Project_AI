const BRIDGE_PORT_START = 8787;
const BRIDGE_PORT_END = 8797;
// Keep discovery aligned with the Bridge/Extension contract.  A mismatched
// value makes the Project UI report the Extension as offline even when the
// local Bridge is connected and Flow is authenticated.
const BLUE_VIRAL_BRIDGE_PROTOCOL_VERSION = 4;

let bridgeBaseUrlPromise: Promise<string> | null = null;

async function discoverBridgeBaseUrl() {
  const attempts = Array.from(
    { length: BRIDGE_PORT_END - BRIDGE_PORT_START + 1 },
    (_, index) => BRIDGE_PORT_START + index,
  ).map(async (port) => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
        cache: "no-store",
        signal: AbortSignal.timeout(1_000),
      });
      if (!response.ok) return null;
      const health = await response.json() as {
        service?: string;
        protocolVersion?: number;
      };
      return health.service === "blue-viral" && health.protocolVersion === BLUE_VIRAL_BRIDGE_PROTOCOL_VERSION
        ? `http://127.0.0.1:${port}`
        : null;
    } catch {
      return null;
    }
  });
  const matches = await Promise.all(attempts);
  const baseUrl = matches.find((value): value is string => Boolean(value));
  if (!baseUrl) throw new Error("Local Bridge ไม่ทำงาน กรุณาเปิดหรือ restart Blue Viral");
  return baseUrl;
}

export async function localBridgeFetch(path: string, init?: RequestInit) {
  bridgeBaseUrlPromise ||= discoverBridgeBaseUrl();
  try {
    const baseUrl = await bridgeBaseUrlPromise;
    return await fetch(`${baseUrl}${path}`, init);
  } catch {
    bridgeBaseUrlPromise = null;
    const baseUrl = await (bridgeBaseUrlPromise = discoverBridgeBaseUrl());
    return fetch(`${baseUrl}${path}`, init);
  }
}
