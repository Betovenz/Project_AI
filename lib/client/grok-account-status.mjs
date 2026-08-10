const EMPTY_STATUS = {
  state: "checking",
  connected: false,
  authenticated: false,
  sessionState: "unavailable",
  accountIdentifier: null,
  generationEnabled: false,
  checkedAt: null,
};

export function normalizeGrokAccountStatus(value, state = "ready") {
  if (state === "checking") return { ...EMPTY_STATUS };
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const allowedSessions = new Set(["authenticated", "login_required", "expired", "offline", "unsupported", "unavailable"]);
  const sessionState = allowedSessions.has(source.sessionState) ? source.sessionState : "unavailable";
  const connected = source.connected === true;
  const authenticated = connected && source.authenticated === true && sessionState === "authenticated";
  const identifier = authenticated && typeof source.accountIdentifier === "string"
    ? source.accountIdentifier.trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200)
    : "";
  return {
    state: "ready",
    connected,
    authenticated,
    sessionState,
    accountIdentifier: identifier || null,
    generationEnabled: authenticated && source.generationEnabled === true,
    checkedAt: typeof source.checkedAt === "string" ? source.checkedAt : null,
  };
}

export function grokAccountPresentation(status) {
  if (!status || status.state === "checking") return { tone: "connecting", connection: "Connecting", account: "Checking Grok connection", canConnect: false };
  if (status.sessionState === "unsupported") return { tone: "unsupported", connection: "Unsupported", account: "This version does not support Grok connection", canConnect: false };
  if (status.sessionState === "expired") return { tone: "expired", connection: "Session expired", account: "Grok needs to be connected again", canConnect: true };
  if (status.sessionState === "login_required") return { tone: "login-required", connection: "Login required", account: "Sign in to Grok to connect", canConnect: true };
  if (!status.connected || !status.authenticated) return { tone: "offline", connection: "Offline", account: "Grok is not connected", canConnect: true };
  return { tone: "connected", connection: "Connected", account: status.accountIdentifier || "Grok account connected", canConnect: false };
}
