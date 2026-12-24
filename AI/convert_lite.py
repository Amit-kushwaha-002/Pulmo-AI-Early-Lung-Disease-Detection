"""Convert the existing trained H5 to float32 LiteRT and require numerical parity."""
import hashlib
import json
import os
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
os.environ.setdefault("CUDA_VISIBLE_DEVICES", "-1")

import numpy as np
import tensorflow as tf
from ai_edge_litert.interpreter import Interpreter
from tensorflow.python.framework.convert_to_constants import convert_variables_to_constants_v2

root = Path(__file__).resolve().parents[1]
source = root / "AI/model/lung_model.h5"
out = root / "AI-lite/model"
out.mkdir(parents=True, exist_ok=True)
model_file = out / "lung_model.tflite"

def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

model = tf.keras.models.load_model(source, compile=False)
if len(model.inputs) != 1 or tuple(model.inputs[0].shape[1:]) != (224, 224, 3):
    raise ValueError(f"Unsupported model input shape: {model.input_shape}")
if len(model.outputs) != 1 or tuple(model.outputs[0].shape[1:]) != (14,):
    raise ValueError(f"Unexpected model output shape: {model.output_shape}")

@tf.function(input_signature=[tf.TensorSpec([1, 224, 224, 3], tf.float32)])
def serving(image):
    return model(image, training=False)

# Freeze the original trained variables; do not quantize, retrain, or modify weights.
concrete = serving.get_concrete_function()
frozen = convert_variables_to_constants_v2(concrete)
converter = tf.lite.TFLiteConverter.from_concrete_functions([frozen])
converter.target_spec.supported_ops = [tf.lite.OpsSet.TFLITE_BUILTINS]
converter.optimizations = []
model_file.write_bytes(converter.convert())

interpreter = Interpreter(model_path=str(model_file), num_threads=1)
interpreter.allocate_tensors()
input_details = interpreter.get_input_details()
output_details = interpreter.get_output_details()
assert len(input_details) == 1 and len(output_details) == 1
assert tuple(input_details[0]["shape"]) == (1, 224, 224, 3)
assert tuple(output_details[0]["shape"]) == (1, 14)
assert input_details[0]["dtype"] == np.float32 and output_details[0]["dtype"] == np.float32

rng = np.random.default_rng(42)
inputs = [np.zeros((1, 224, 224, 3), np.float32), np.ones((1, 224, 224, 3), np.float32)]
inputs.extend(rng.random((1, 224, 224, 3), dtype=np.float32) for _ in range(6))
max_diff = 0.0
for image in inputs:
    expected = np.asarray(model(image, training=False))
    interpreter.set_tensor(input_details[0]["index"], image)
    interpreter.invoke()
    actual = interpreter.get_tensor(output_details[0]["index"])
    np.testing.assert_allclose(actual, expected, atol=1e-4, rtol=1e-3)
    if not np.all(np.isfinite(actual)):
        raise ValueError("Non-finite model output")
    max_diff = max(max_diff, float(np.max(np.abs(actual - expected))))
    if not np.array_equal(actual >= 0.2, expected >= 0.2):
        raise ValueError("The model threshold decisions differ")

manifest = {
    "source": "AI/model/lung_model.h5",
    "source_sha256": digest(source),
    "tflite_sha256": digest(model_file),
    "format": "float32-tflite",
    "input_shape": [1, 224, 224, 3],
    "output_shape": [1, 14],
    "parity_test_cases": len(inputs),
    "max_absolute_difference": max_diff,
    "parity_verified": True,
}
(out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
print(json.dumps(manifest))
