import asyncio
import importlib.util
import json
import os
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path


AUTOGT_ROOT = Path(os.environ.get("BLUE_VIRAL_AUTOGT_REF", r"C:\Users\Blue\Documents\AutoGT Pro"))
REF_BRIDGE = AUTOGT_ROOT / "lib" / "media-core" / "flow_backend_bridge.py"
BANANA_2_IMAGE_MODEL = "NARWHAL"
ABRA_REFERENCE_VIDEO_MODEL = "abra_r2v_10s"
ALLOWED_VIDEO_MODELS = {ABRA_REFERENCE_VIDEO_MODEL, "veo_3_1_i2v_lite"}


class FlowPreSubmitError(RuntimeError):
    """A local contract failure proven to occur before any provider HTTP request."""


def load_reference():
    if not REF_BRIDGE.is_file():
        raise RuntimeError("AutoGT Pro Flow backend reference is unavailable")
    spec = importlib.util.spec_from_file_location("blueviral_autogt_flow_reference", REF_BRIDGE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def account_context(reference, payload):
    labs_generate, _ = reference.load_labs_engine()
    client = labs_generate.LabsGenerateClient(timeout=180.0)
    access_token, cookie_header, _ = await reference.get_labs_access_token(
        client,
        cookie_inject=reference.first_text(payload.get("cookieInject")),
        labs_cookie=reference.first_text(payload.get("cookie")),
    )
    return client, access_token, cookie_header


def deep_find(value, key):
    if isinstance(value, dict):
        if value.get(key):
            return value.get(key)
        for nested in value.values():
            found = deep_find(nested, key)
            if found:
                return found
    elif isinstance(value, list):
        for nested in value:
            found = deep_find(nested, key)
            if found:
                return found
    return None


async def start_abra_reference_video(reference, payload, options):
    project_id = reference.first_text(options.get("projectId"), payload.get("projectId"))
    prompt = reference.first_text(options.get("promptVideo"), payload.get("prompt"))
    storyboard_media_id = reference.first_text(options.get("startImageMediaId"), payload.get("startImageMediaId"))
    recaptcha_token = reference.first_text(payload.get("videoCaptcha"))
    if not project_id or not prompt or not storyboard_media_id or not recaptcha_token:
        raise RuntimeError("Abra Reference-to-Video requires project, prompt, Storyboard mediaId, and fresh captcha")

    labs_generate, _ = reference.load_labs_engine()
    client, access_token, _ = await account_context(reference, payload)
    required_runtime = ("_client_context", "_session_id", "VIDEO_ASPECTS", "SANDBOX_BASE")
    if any(not hasattr(labs_generate, name) for name in required_runtime):
        raise RuntimeError("AutoGT Labs Reference-to-Video transport contract is unavailable")
    if not all(hasattr(client, name) for name in ("_http", "_post", "poll_video")):
        raise RuntimeError("AutoGT Labs Reference-to-Video client primitives are unavailable")

    try:
        context = labs_generate._client_context(
            recaptcha_token,
            project_id,
            labs_generate._session_id(),
            tier=None,
        )
    except TypeError as exc:
        raise FlowPreSubmitError("FLOW_R2V_CLIENT_CONTEXT_CONTRACT_INVALID") from exc
    aspect_ratio = labs_generate.VIDEO_ASPECTS.get("portrait")
    if not aspect_ratio:
        raise RuntimeError("AutoGT Labs portrait video aspect contract is unavailable")
    seed = int(options.get("seed")) if str(options.get("seed") or "").isdigit() else secrets.randbelow(1_000_000)
    batch_id = reference.first_text(options.get("batchId")) or str(uuid.uuid4())
    request = {
        "aspectRatio": aspect_ratio,
        "textInput": {"structuredPrompt": {"parts": [{"text": prompt}]}},
        "videoModelKey": ABRA_REFERENCE_VIDEO_MODEL,
        "seed": seed,
        "metadata": {},
        "referenceImages": [{
            "mediaId": storyboard_media_id,
            "imageUsageType": "IMAGE_USAGE_TYPE_ASSET",
        }],
    }
    body = {
        "mediaGenerationContext": {
            "batchId": batch_id,
            "audioFailurePreference": "BLOCK_SILENCED_VIDEOS",
        },
        "clientContext": context,
        "requests": [request],
        "useV2ModelConfig": True,
    }
    endpoint = f"{labs_generate.SANDBOX_BASE}/video:batchAsyncGenerateVideoReferenceImages"
    async with client._http(None) as http_client:
        data = await client._post(http_client, endpoint, access_token, body)
    media_entries = data.get("media") if isinstance(data, dict) else None
    media_name = media_entries[0].get("name") if isinstance(media_entries, list) and media_entries and isinstance(media_entries[0], dict) else None
    media_name = media_name or deep_find(data, "name")
    workflows = data.get("workflows") if isinstance(data, dict) else None
    workflow_id = workflows[0].get("name") if isinstance(workflows, list) and workflows and isinstance(workflows[0], dict) else None
    workflow_id = workflow_id or deep_find(data, "workflowId")
    if not media_name:
        raise RuntimeError("Abra Reference-to-Video start returned no media name")
    return {
        "ok": True,
        "projectId": project_id,
        "pendingMediaName": str(media_name),
        "workflowId": str(workflow_id or ""),
        "batchId": batch_id,
        "seed": seed,
        "startImageMediaId": storyboard_media_id,
        "referenceImageIds": [storyboard_media_id],
        "videoModel": ABRA_REFERENCE_VIDEO_MODEL,
        "videoGenerationMode": "VIDEO_GENERATION_MODE_REFERENCE_TO_VIDEO",
    }


async def poll_abra_reference_video(reference, payload, options):
    project_id = reference.first_text(options.get("projectId"), payload.get("projectId"))
    media_name = reference.first_text(options.get("pendingMediaName"))
    workflow_id = reference.first_text(options.get("workflowId"))
    storyboard_media_id = reference.first_text(options.get("startImageMediaId"))
    if not project_id or not media_name or not storyboard_media_id:
        raise RuntimeError("Abra Reference-to-Video poll requires the persisted accepted checkpoint")
    client, access_token, cookie_header = await account_context(reference, payload)
    generated = await reference.with_timeout(
        "Google Flow Abra Reference-to-Video polling",
        client.poll_video(
            access_token=access_token,
            media_name=media_name,
            project_id=project_id,
            cookie_header=cookie_header,
            timeout=1200.0,
            interval=5.0,
            proxy=None,
        ),
        seconds=1210,
    )
    result = reference.media_to_result(generated, "video", project_id)
    if not result.get("workflowId") and workflow_id:
        result["workflowId"] = str(workflow_id)
    result["startImageMediaId"] = storyboard_media_id
    result["referenceImageIds"] = [storyboard_media_id]
    result["videoModel"] = ABRA_REFERENCE_VIDEO_MODEL
    result["videoGenerationMode"] = "VIDEO_GENERATION_MODE_REFERENCE_TO_VIDEO"
    return result


async def generate_abra_reference_video(reference, payload, options):
    accepted = await start_abra_reference_video(reference, payload, options)
    poll_options = {**options, **accepted}
    return await poll_abra_reference_video(reference, payload, poll_options)


async def run(payload):
    reference = load_reference()
    operation = str(payload.get("operation") or "generate").strip().lower()
    options = payload.get("options") or {}
    if operation == "probe_session":
        _, access_token, _ = await account_context(reference, payload)
        if not access_token:
            raise RuntimeError("Google Flow Direct API session is not authenticated")
        return {"ok": True, "authenticated": True}
    if operation == "create_project":
        client, _, cookie_header = await account_context(reference, payload)
        project_id = await reference.with_timeout(
            "Google Flow create project",
            client.create_project(cookie_header=cookie_header, title="Blue Viral"),
            seconds=60,
        )
        if not project_id:
            raise RuntimeError("Google Flow project was not created")
        return {"ok": True, "projectId": project_id}
    if operation == "start_reference_video":
        return await start_abra_reference_video(reference, payload, options)
    if operation == "poll_reference_video":
        return await poll_abra_reference_video(reference, payload, options)
    if operation == "get_credits":
        _, access_token, _ = await account_context(reference, payload)
        labs_module = sys.modules.get("triple_bot_app.labs")
        credit_urls = tuple(getattr(labs_module, "CREDIT_URLS", ()))
        api_key = str(getattr(labs_module, "LABS_API_KEY", "") or "").strip()
        find_credit = getattr(labs_module, "find_credit", None)
        if not credit_urls or not api_key or not callable(find_credit):
            raise RuntimeError("AutoGT Labs credit lookup contract is unavailable")

        def fetch_credit():
            last_error = None
            for raw_url in credit_urls:
                try:
                    parsed = urllib.parse.urlsplit(str(raw_url))
                    if parsed.scheme != "https" or parsed.hostname != "aisandbox-pa.googleapis.com" or parsed.path != "/v1/credits":
                        continue
                    query = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
                    query.append(("key", api_key))
                    url = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urllib.parse.urlencode(query), ""))
                    request = urllib.request.Request(url, headers={
                        "Accept": "*/*",
                        "Authorization": f"Bearer {access_token}",
                        "Origin": "https://labs.google",
                        "Referer": "https://labs.google/",
                    })
                    with urllib.request.urlopen(request, timeout=30) as response:
                        body = response.read(1024 * 1024 + 1)
                    if len(body) > 1024 * 1024:
                        raise RuntimeError("Google Flow credit response is too large")
                    response_payload = json.loads(body.decode("utf-8", errors="strict"))
                    credit = find_credit(response_payload)
                    if credit is None or int(credit) < 0:
                        raise RuntimeError("Google Flow did not return remaining credits")
                    subscription_credit = response_payload.get("subscriptionCredits") if isinstance(response_payload, dict) else None
                    if subscription_credit is not None and (not isinstance(subscription_credit, (int, float)) or int(subscription_credit) < 0):
                        raise RuntimeError("Google Flow returned invalid subscription credits")
                    return {
                        "credits": int(credit),
                        "subscriptionCredits": int(subscription_credit) if subscription_credit is not None else None,
                    }
                except urllib.error.HTTPError as exc:
                    if exc.code in (401, 403):
                        raise RuntimeError("FLOW_CREDIT_SESSION_EXPIRED") from exc
                    last_error = exc
                except Exception as exc:
                    last_error = exc
            if last_error:
                raise RuntimeError("Google Flow credit lookup failed") from last_error
            raise RuntimeError("Google Flow credit endpoint is unavailable")

        credits = await asyncio.to_thread(fetch_credit)
        return {"ok": True, **credits}
    if operation == "upload_reference":
        project_id = reference.first_text(options.get("projectId"), payload.get("projectId"))
        image_source = reference.first_text(options.get("referenceImage"), payload.get("referenceImage"))
        if not project_id or not image_source:
            raise RuntimeError("Flow project and Character reference image are required")
        client, access_token, _ = await account_context(reference, payload)
        media_id = await reference.upload_reference_image(
            client,
            access_token=access_token,
            project_id=project_id,
            image_source=image_source,
        )
        if not media_id:
            raise RuntimeError("Flow did not return a Character reference mediaId")
        return {"ok": True, "projectId": project_id, "mediaId": media_id}

    forwarded = dict(payload)
    forwarded_options = dict(options)
    media_type = str(payload.get("mediaType") or "").strip().lower()
    if media_type == "image":
        requested_image_model = str(forwarded_options.get("imageModel") or BANANA_2_IMAGE_MODEL).strip()
        if requested_image_model != BANANA_2_IMAGE_MODEL:
            raise RuntimeError("Project image generation requires Banana 2 (NARWHAL)")
        forwarded_options["imageModel"] = BANANA_2_IMAGE_MODEL
        if forwarded_options.get("seed") is not None:
            try:
                forwarded_options["seed"] = int(forwarded_options["seed"])
            except (TypeError, ValueError) as exc:
                raise RuntimeError("Project image seed must be an integer") from exc
    requested_video_model = str(forwarded_options.get("videoModelName") or forwarded_options.get("videoModel") or "").strip()
    if media_type == "video":
        if requested_video_model not in ALLOWED_VIDEO_MODELS:
            raise RuntimeError("Unsupported Flow video model")
        start_image_media_id = str(forwarded_options.get("startImageMediaId") or payload.get("startImageMediaId") or "").strip()
        if not start_image_media_id:
            raise RuntimeError("Flow video generation requires the persisted Storyboard mediaId")
        forwarded_options["startImageMediaId"] = start_image_media_id
        forwarded_options["videoModel"] = requested_video_model
        forwarded_options["videoModelName"] = requested_video_model
    forwarded["options"] = forwarded_options

    reference_ids = forwarded_options.get("referenceImageIds") or []
    reference_ids = [str(value).strip() for value in reference_ids if str(value).strip()]
    original_upload = reference.upload_reference_image
    original_video_model = reference.video_model_value
    if requested_video_model in ALLOWED_VIDEO_MODELS:
        reference.video_model_value = lambda _value: requested_video_model

    if media_type == "video" and requested_video_model == ABRA_REFERENCE_VIDEO_MODEL:
        try:
            return await generate_abra_reference_video(reference, forwarded, forwarded_options)
        finally:
            reference.video_model_value = original_video_model

    if not reference_ids:
        try:
            result = await reference.run(forwarded)
        finally:
            reference.video_model_value = original_video_model
        if media_type == "image" and forwarded_options.get("seed") is not None:
            result["seed"] = forwarded_options["seed"]
        return result

    async def existing_reference(*_args, **_kwargs):
        return reference_ids[0]

    reference.upload_reference_image = existing_reference
    forwarded_options["productImage"] = "blueviral-existing-character-reference"
    try:
        result = await reference.run(forwarded)
    finally:
        reference.upload_reference_image = original_upload
        reference.video_model_value = original_video_model
    result["referenceImageIds"] = reference_ids
    if media_type == "image" and forwarded_options.get("seed") is not None:
        result["seed"] = forwarded_options["seed"]
    return result


def main():
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8", errors="replace") or "{}")
    try:
        result = asyncio.run(run(payload))
        code = 0
    except Exception as exc:
        result = {
            "ok": False,
            "error": str(exc),
            **({
                "code": "FLOW_PRE_SUBMIT_FAILED",
                "safeToRetry": True,
                "submitState": "before_http_submit",
            } if isinstance(exc, FlowPreSubmitError) else {}),
        }
        code = 1
    sys.stdout.buffer.write((json.dumps(result, ensure_ascii=False) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()
    if code:
        sys.exit(code)


if __name__ == "__main__":
    main()
