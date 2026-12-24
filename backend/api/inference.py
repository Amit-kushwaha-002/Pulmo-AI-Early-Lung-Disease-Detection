"""Authenticated lightweight inference using the converted, parity-verified H5 model."""
import hashlib
import io
import json
import os
import secrets
import threading
import warnings
from pathlib import Path

import numpy as np
from ai_edge_litert.interpreter import Interpreter
from PIL import Image, UnidentifiedImageError
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

DISEASES = ["Atelectasis", "Cardiomegaly", "Effusion", "Infiltration", "Mass", "Nodule", "Pneumonia", "Pneumothorax", "Consolidation",
            "Edema", "Emphysema", "Fibrosis", "Pleural_Thickening", "Hernia"]
MAX_UPLOAD_BYTES = 4 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 20_000_000
MODEL_DIR = Path(__file__).resolve().parent / "model"
lock = threading.RLock()
interpreter = None
metadata = None
warmup_verified = False

app = FastAPI(title="Pulmo AI Lite inference", docs_url=None, redoc_url=None, openapi_url=None)

def load_model():
    global interpreter, metadata
    with lock:
        if interpreter is not None:
            return interpreter
        manifest = json.loads((MODEL_DIR / "manifest.json").read_text())
        model_path = MODEL_DIR / "lung_model.tflite"
        if not manifest.get("parity_verified") or hashlib.sha256(model_path.read_bytes()).hexdigest() != manifest.get("tflite_sha256"):
            raise RuntimeError("Verified model artifact unavailable")
        candidate = Interpreter(model_path=str(model_path), num_threads=1)
        candidate.allocate_tensors()
        if len(candidate.get_input_details()) != 1 or len(candidate.get_output_details()) != 1:
            raise RuntimeError("Unexpected model signature")
        if tuple(candidate.get_input_details()[0]["shape"]) != (1, 224, 224, 3) or tuple(candidate.get_output_details()[0]["shape"]) != (1, 14):
            raise RuntimeError("Unexpected model shape")
        if candidate.get_input_details()[0]["dtype"] != np.float32 or candidate.get_output_details()[0]["dtype"] != np.float32:
            raise RuntimeError("Unexpected model dtype")
        interpreter, metadata = candidate, manifest
        return interpreter

def infer(image):
    with lock:
        engine = load_model()
        engine.set_tensor(engine.get_input_details()[0]["index"], image)
        engine.invoke()
        prediction = engine.get_tensor(engine.get_output_details()[0]["index"])[0].copy()
        if prediction.shape != (14,) or not np.all(np.isfinite(prediction)):
            raise RuntimeError("Unexpected prediction")
        return prediction

@app.get("/")
@app.get("/health")
@app.get("/api/inference")
@app.get("/api/inference.py")
@app.get("/backend/api/inference.py")
def health():
    global warmup_verified
    try:
        # One actual synthetic forward pass, without sending an image or returning a medical result.
        with lock:
            if not warmup_verified:
                infer(np.zeros((1, 224, 224, 3), dtype=np.float32))
                warmup_verified = True
        loaded = True
    except Exception as exc:
        print("Model readiness failed:", type(exc).__name__)
        loaded = False
    configured = bool(os.getenv("AI_SERVICE_TOKEN"))
    return JSONResponse(status_code=200 if loaded and configured else 503, content={
        "status": "healthy" if loaded and configured else "unavailable",
        "model_loaded": loaded,
        "authentication_configured": configured,
        "model_format": "float32-tflite" if loaded else None,
        "parity_verified": bool(metadata and metadata.get("parity_verified")) if loaded else False,
    })

def predict_image(contents):
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(contents)) as source:
            if source.format not in ("JPEG", "PNG"):
                raise ValueError("Unsupported image format")
            image = source.convert("RGB").resize((224, 224))
            array = np.expand_dims(np.asarray(image, dtype=np.float32) / 255.0, axis=0)
    prediction = infer(array)
    results = sorted([(DISEASES[i], float(probability)) for i, probability in enumerate(prediction) if probability >= 0.2], key=lambda item: item[1], reverse=True)
    if results:
        return {"status": "Disease Detected", "predictions": [f"{name} → {score * 100:.2f}%" for name, score in results[:3]]}
    i = int(np.argmax(prediction))
    return {"status": "Normal / Low Risk", "top_prediction": f"{DISEASES[i]} ({prediction[i] * 100:.2f}%)"}

@app.post("/")
@app.post("/predict")
@app.post("/api/inference")
@app.post("/api/inference.py")
@app.post("/backend/api/inference.py")
async def predict(file: UploadFile = File(...), authorization: str | None = Header(default=None)):
    try:
        token = os.getenv("AI_SERVICE_TOKEN")
        if not token:
            raise HTTPException(503, "Inference authentication not configured.")
        if not authorization or not secrets.compare_digest(authorization, "Bearer " + token):
            raise HTTPException(401, "Unauthorized.")
        if file.content_type not in ("image/jpeg", "image/png"):
            raise HTTPException(400, "A JPEG or PNG image is required.")
        contents = await file.read(MAX_UPLOAD_BYTES + 1)
        if not contents or len(contents) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, "Image is empty or exceeds 4 MB.")
        try:
            return await run_in_threadpool(predict_image, contents)
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
            raise HTTPException(400, "Invalid image.")
        except Exception as exc:
            print("Inference failure:", type(exc).__name__)
            raise HTTPException(503, "Inference unavailable. No analysis performed.")
    finally:
        await file.close()
