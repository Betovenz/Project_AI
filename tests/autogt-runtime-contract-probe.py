import importlib.util
import inspect
import json
import types
from pathlib import Path


REF_BRIDGE = Path(r"C:\Users\Blue\Documents\AutoGT Pro\lib\media-core\flow_backend_bridge.py")


def load_reference():
    spec = importlib.util.spec_from_file_location("blueviral_contract_probe", REF_BRIDGE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def code_strings(function):
    found = set()

    def visit(value):
        if isinstance(value, str):
            found.add(value)
        elif isinstance(value, (tuple, list, set, frozenset)):
            for item in value:
                visit(item)
        elif isinstance(value, types.CodeType):
            visit(value.co_consts)

    visit(function.__code__.co_consts)
    return found


reference = load_reference()
labs_generate, _ = reference.load_labs_engine()
generate_image = labs_generate.LabsGenerateClient.generate_image
image_strings = code_strings(generate_image)
client = labs_generate.LabsGenerateClient
client_context_signature = inspect.signature(labs_generate._client_context)
client_context_parameters = list(client_context_signature.parameters.values())

result = {
    "imageSignature": str(inspect.signature(generate_image)),
    "imageEndpoint": any("flowMedia:batchGenerateImages" in value for value in image_strings),
    "imageInputs": "imageInputs" in image_strings,
    "imageModelName": "imageModelName" in image_strings,
    "hasHttpTransport": hasattr(client, "_http") and hasattr(client, "_post"),
    "hasVideoPoll": hasattr(client, "poll_video"),
    "hasClientContext": hasattr(labs_generate, "_client_context") and hasattr(labs_generate, "_session_id"),
    "clientContextSignature": str(client_context_signature),
    "clientContextThreePositional": sum(
        parameter.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
        for parameter in client_context_parameters
    ) == 3,
    "clientContextTierKeywordOnly": any(
        parameter.name == "tier" and parameter.kind == inspect.Parameter.KEYWORD_ONLY
        for parameter in client_context_parameters
    ),
    "hasPortraitAspect": bool(getattr(labs_generate, "VIDEO_ASPECTS", {}).get("portrait")),
}
print(json.dumps(result, sort_keys=True))
