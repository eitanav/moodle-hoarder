import json
import os


def get_cuda_device_count():
    return json.loads(os.environ.get("MH_FAKE") or "{}").get("gpus", 0)


def get_supported_compute_types(device):
    return {"float16", "int8_float16", "int8", "float32"} if device == "cuda" else {"int8", "float32"}
