# Blue Viral Pipeline Bridge

A standalone Chrome Manifest V3 extension that connects Blue Viral's local runner to Google Flow. It supports connection discovery, liveness checks, privacy-preserving session correlation, provider-tab opening, fresh reCAPTCHA minting, and correlated job/status messages. It does not generate media through the Flow UI.

## Load unpacked

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select the `Blue Viral Beta/extension` directory (the directory containing `manifest.json`).
5. Pin **Blue Viral Pipeline Bridge** if you want its connection and provider status visible from the toolbar.

Reload the extension from `chrome://extensions` after changing its source.

## Local discovery contract

The extension follows the reference project's discovery shape without copying its sensitive browser-session features:

- Scan `127.0.0.1` ports `8787` through `8797`.
- Request `GET /api/health` with credentials omitted.
- Accept only a JSON response that identifies Blue Viral and protocol version 3:

```json
{
  "service": "blue-viral",
  "protocolVersion": 2,
  "status": "ok"
}
```

- Connect to `ws://127.0.0.1:<discovered-port>/ws/extension`.
- Remember only the discovered port and non-sensitive UI status in `chrome.storage.local`.

The service should validate the WebSocket `Origin` header against the installed extension origin. The extension also validates protocol version, message type, job ID, action, provider, JSON shape, and message size before acting.

## Envelope protocol

Every message is a JSON envelope:

```json
{
  "v": 2,
  "type": "ext.command",
  "jobId": "job-2026-0001",
  "data": {
    "action": "status"
  }
}
```

`jobId` may be `null`, or a 1–128 character identifier containing letters, digits, `.`, `_`, `:`, or `-`. Messages larger than 64 KiB are discarded.

### Extension to pipeline

- `ext.hello`: sent after every socket open/reconnect with stable `installId`, profile label, version, protocol, and the exact six capabilities.
- `ext.ping` / `ext.pong`: correlated liveness frames only; they are protocol messages and are not advertised capabilities.

## Required installed build

The source build is Extension **0.9.2**, protocol **3**, with exactly these capabilities:

`ping,status,ensureFlowTab,harvestLabs,mintCaptcha,refreshCaptcha`

After updating source, open `chrome://extensions`, enable Developer mode, and click **Reload** on **Blue Viral Pipeline Bridge**. Confirm `/api/extension/status` reports version `0.9.2`, compatibility `ok: true`, and no missing/unexpected/duplicate capabilities before pressing Run.

The MV3 worker uses a 0.5-minute alarm plus bidirectional correlated heartbeat frames. The Bridge pings every 15 seconds, requires a pong within 10 seconds, and waits up to 45 seconds for the same `installId` to reconnect before a media/captcha stage fails. Close diagnostics contain only timestamps, numeric close code, reason category, and reconnect count.
- `ext.status`: non-terminal status correlated by `jobId`.
- `ext.result`: terminal successful result correlated by `jobId`.
- `ext.error`: terminal validation or command error correlated by `jobId` where possible.

### Pipeline to extension

- `ext.ping`: liveness request; replies with `ext.result`.
- `ext.command` with one of these allowlisted actions:
  - `ping`
  - `status`
  - `ensureFlowTab`, with `data.provider: "google_flow"`
  - `mintCaptcha` and `refreshCaptcha`
  - `harvestLabs` for the authenticated Flow profile

Example Flow-tab command:

```json
{
  "v": 3,
  "type": "ext.command",
  "jobId": "job-2026-0002",
  "data": {
    "action": "ensureFlowTab",
    "provider": "google_flow"
  }
}
```

The advertised capability set is exactly `ping,status,ensureFlowTab,harvestLabs,mintCaptcha,refreshCaptcha`. Missing, unexpected, duplicate, or malformed capabilities fail preflight before a queue claim. Popup-only provider navigation remains an internal Extension message and is not a WebSocket capability. Account connect/reconnect uses `harvestLabs` to return the current Chrome-profile Labs/Google session to the local backend account store. Each image and video request uses `mintCaptcha` with a fresh `IMAGE_GENERATION` or `VIDEO_GENERATION` action. The extension never creates a Flow project, uploads an image, types a prompt, selects a mode, clicks Generate, or scrapes a result. Arbitrary URLs and arbitrary script execution are not supported.

Provider status has this shape:

```json
{
  "tabOpen": true,
  "loginState": "signed_in"
}
```

`loginState` is limited to `signed_in`, `signed_out`, or `unknown`. It is inferred from page UI markers. The extension does not read account identifiers, credential fields, cookies, access tokens, or request headers.

## Permission and security boundaries

The manifest uses only `alarms`, `cookies`, `storage`, and `tabs`, plus narrow host access for localhost, Google Flow, Grok, and TikTok. The cookie permission is used solely to correlate the currently authenticated Flow profile with the localhost Bridge; it is never logged or sent to the frontend. It has no `downloads`, `webRequest`, `nativeMessaging`, or broad all-sites permission.

This extension contains no token/header sniffer, `x-statsig-id` interception, cookie harvesting, generation-response interception, credential logging, or native host launcher.

For direct Character Generate, the Bridge may call only `ensureFlowTab`,
`mintCaptcha`, and `refreshCaptcha`. The extension reuses the most
recent labs.google Flow tab or opens one background tab, executes
`grecaptcha.enterprise.execute` in that page's MAIN world, and returns only the
fresh token to the localhost Bridge. After a Flow "unusual activity" response,
`refreshCaptcha` performs the same `/fx` → `/fx/tools/flow` context refresh
used by the reference implementation. It never fills the prompt, attaches a
reference, clicks Generate, or reads the generated image response.

The localhost service is a trust boundary. Keep the health identity check and server-side WebSocket origin validation in place; do not weaken discovery to accept any HTTP service that happens to occupy a scanned port.
