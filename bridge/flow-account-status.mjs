const DEFAULT_CACHE_TTL_MS = 15_000;
const RETRYABLE_CREDIT_CODES = new Set([
  "FLOW_CREDIT_SESSION_EXPIRED",
  "FLOW_LOGIN_REQUIRED",
  "FLOW_SESSION_UNAVAILABLE",
]);

export class FlowCreditStatusError extends Error {
  constructor(code = "FLOW_CREDIT_UNAVAILABLE", message = "Google Flow credits are unavailable. Re-connect Flow and retry.", action = "reconnect_flow") {
    super(message);
    this.name = "FlowCreditStatusError";
    this.code = code;
    this.action = action;
  }
}

function safeIdentifier(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200) : null;
}

function accountIdentity(account) {
  return safeIdentifier(account?.id || account?.email || account?.displayName || account?.label);
}

function safeStatus(value, checkedAt, freshness = "unavailable") {
  const connected = value?.connected === true;
  const authenticated = connected && value?.authenticated === true;
  const allowedStates = new Set(["authenticated", "login_required", "expired", "offline", "unavailable"]);
  const requestedState = typeof value?.sessionState === "string" ? value.sessionState : "";
  const sessionState = allowedStates.has(requestedState)
    ? requestedState
    : authenticated ? "authenticated" : connected ? "login_required" : "offline";
  const rawCredits = value?.remainingCredits;
  const credits = rawCredits === null || rawCredits === undefined || rawCredits === "" ? Number.NaN : Number(rawCredits);
  return {
    provider: "google_flow",
    connected,
    authenticated,
    sessionState,
    accountIdentifier: authenticated ? safeIdentifier(value?.accountIdentifier) : null,
    remainingCredits: Number.isInteger(credits) && credits >= 0 ? credits : null,
    checkedAt: new Date(checkedAt).toISOString(),
    freshness: ["live", "cached", "unavailable"].includes(freshness) ? freshness : "unavailable",
  };
}

function creditError(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  if (code === "FLOW_PROFILE_MISMATCH") {
    return new FlowCreditStatusError(code, "Selected Google Flow profile no longer matches the generation account.", "select_flow_account");
  }
  if (code === "FLOW_CREDIT_EMPTY") {
    return new FlowCreditStatusError(code, "Selected Google Flow account has no remaining credits.", "review_flow_credits");
  }
  return new FlowCreditStatusError();
}

export function createFlowAccountStatusService({
  resolveConnection,
  resolveAccount,
  refreshAccount,
  lookupCredits,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  now = () => Date.now(),
}) {
  if (typeof resolveConnection !== "function" || typeof resolveAccount !== "function"
    || typeof refreshAccount !== "function" || typeof lookupCredits !== "function") {
    throw new TypeError("Flow account status providers are required");
  }
  const cache = new Map();
  const inFlight = new Map();

  async function resolveBoundAccount(bindingKey, expectedAccountIdentity = "") {
    const account = await resolveAccount(bindingKey);
    if (!account?.installId || account.installId !== bindingKey) {
      throw Object.assign(new Error("profile mismatch"), { code: "FLOW_PROFILE_MISMATCH" });
    }
    const identity = accountIdentity(account);
    if (!identity || (expectedAccountIdentity && identity !== expectedAccountIdentity)) {
      throw Object.assign(new Error("account mismatch"), { code: "FLOW_PROFILE_MISMATCH" });
    }
    return { account, identity };
  }

  async function refresh(connection, expectedAccountIdentity = "") {
    const bindingKey = connection.bindingKey;
    let selected;
    try {
      selected = await resolveBoundAccount(bindingKey, expectedAccountIdentity);
    } catch (error) {
      throw creditError(error);
    }
    let retried = false;
    while (true) {
      try {
        const remainingCredits = await lookupCredits(selected.account);
        if (!Number.isInteger(remainingCredits) || remainingCredits < 0) {
          throw Object.assign(new Error("invalid credits"), { code: "FLOW_CREDIT_UNAVAILABLE" });
        }
        const checkedAt = now();
        return {
          publicStatus: safeStatus({
            connected: true,
            authenticated: true,
            sessionState: "authenticated",
            accountIdentifier: selected.account.email || selected.account.displayName || selected.account.label || "Google Flow account",
            remainingCredits,
          }, checkedAt, "live"),
          bindingKey,
          accountIdentity: selected.identity,
          checkedAt,
        };
      } catch (error) {
        const code = typeof error?.code === "string" ? error.code : "";
        if (retried || !RETRYABLE_CREDIT_CODES.has(code)) throw creditError(error);
        retried = true;
        await refreshAccount(bindingKey);
        selected = await resolveBoundAccount(bindingKey, selected.identity);
      }
    }
  }

  async function get(options = {}) {
    const current = now();
    const force = options.force === true;
    const failClosed = options.failClosed === true;
    let connection;
    try {
      connection = await resolveConnection();
    } catch {
      if (failClosed) throw new FlowCreditStatusError();
      return safeStatus({ connected: false, authenticated: false, sessionState: "unavailable" }, current);
    }
    if (connection?.connected !== true || connection?.authenticated !== true || !connection.bindingKey) {
      if (failClosed) throw new FlowCreditStatusError("FLOW_CREDIT_UNAVAILABLE", "Google Flow account is not authenticated.", "reconnect_flow");
      return safeStatus(connection, current);
    }
    if (options.expectedBindingKey && options.expectedBindingKey !== connection.bindingKey) {
      throw creditError({ code: "FLOW_PROFILE_MISMATCH" });
    }
    const expectedIdentity = safeIdentifier(options.expectedAccountIdentity);
    const cached = cache.get(connection.bindingKey);
    if (!force && cached && current < cached.expiresAt
      && (!expectedIdentity || cached.accountIdentity === expectedIdentity)) {
      const result = { ...cached.publicStatus, freshness: "cached" };
      if (failClosed && result.remainingCredits === 0) throw creditError({ code: "FLOW_CREDIT_EMPTY" });
      return result;
    }
    const flightKey = `${connection.bindingKey}:${expectedIdentity || "current"}`;
    if (!inFlight.has(flightKey)) {
      const request = refresh(connection, expectedIdentity).then((entry) => {
        cache.set(connection.bindingKey, {
          ...entry,
          expiresAt: now() + Math.max(1_000, Number(cacheTtlMs) || DEFAULT_CACHE_TTL_MS),
        });
        return entry.publicStatus;
      }).finally(() => { inFlight.delete(flightKey); });
      inFlight.set(flightKey, request);
    }
    try {
      const result = { ...(await inFlight.get(flightKey)) };
      if (failClosed && result.remainingCredits === 0) {
        throw creditError({ code: "FLOW_CREDIT_EMPTY" });
      }
      return result;
    } catch (error) {
      if (failClosed) throw creditError(error);
      return safeStatus({
        connected: true,
        authenticated: true,
        sessionState: "authenticated",
      }, now(), "unavailable");
    }
  }

  return {
    get,
    invalidate(bindingKey = "") {
      if (bindingKey) cache.delete(bindingKey);
      else cache.clear();
    },
  };
}
