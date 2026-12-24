import io
import os
import secrets
import threading
import warnings
from contextlib import asynccontextmanager

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
os.environ.setdefault("CUDA_VISIBLE_DEVICES", "-1")

import numpy as np
import tensorflow as tf
from PIL import Image, UnidentifiedImageError
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

DISEASES = [
    "Atelectasis", "Cardiomegaly", "Effusion", "Infiltration", "Mass",
    "Nodule", "Pneumonia", "Pneumothorax", "Consolidation",
    "Edema", "Emphysema", "Fibrosis", "Pleural_Thickening", "Hernia"
]
MODEL_PATH = os.path.join(os.path.dirname(__file__), "model", "lung_model.h5")
MAX_UPLOAD_BYTES = 4 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 20_000_000
MODEL_LOCK = threading.Lock()
model = None

@asynccontextmanager
async def lifespan(app):
    global model
    try:
        model = await run_in_threadpool(tf.keras.models.load_model, MODEL_PATH, compile=False)
        print("Keras model loaded.")
    except Exception as exc:
        model = None
        print("Model startup failed:", type(exc).__name__)
    yield

app = FastAPI(
    title="Pulmo AI Research Inference Service",
    version="1.1.0",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

@app.get("/health")
def health_check():
    configured = bool(os.environ.get("AI_SERVICE_TOKEN"))
    ready = model is not None and configured
    return JSONResponse(
        status_code=200 if ready else 503,
        content={
            "status": "healthy" if ready else "unavailable",
            "model_loaded": model is not None,
            "authentication_configured": configured
        },
    )

def predict_image(contents: bytes):
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(contents)) as source:
            if source.format not in ("JPEG", "PNG"):
                raise ValueError("Unsupported image format")
            image = source.convert("RGB").resize((224, 224))
            array = np.expand_dims(np.array(image, dtype=np.float32) / 255.0, axis=0)

    with MODEL_LOCK:
        predictions = np.asarray(model.predict(array, verbose=0)[0])

    if predictions.shape != (len(DISEASES),) or not np.all(np.isfinite(predictions)):
        raise RuntimeError("Unexpected model output")

    threshold = 0.2
    results = sorted(
        [(DISEASES[i], float(prob)) for i, prob in enumerate(predictions) if prob >= threshold],
        key=lambda item: item[1], reverse=True,
    )
    if results:
        return {
            "status": "Disease Detected",
            "predictions": [f"{disease} → {prob * 100:.2f}%" for disease, prob in results[:3]],
        }
    max_index = int(np.argmax(predictions))
    return {
        "status": "Normal / Low Risk",
        "top_prediction": f"{DISEASES[max_index]} ({predictions[max_index] * 100:.2f}%)",
    }

@app.post("/predict")
async def predict_scan(file: UploadFile = File(...), authorization: str | None = Header(default=None)):
    try:
        token = os.environ.get("AI_SERVICE_TOKEN")
        if not token:
            raise HTTPException(status_code=503, detail="Inference authentication is not configured.")
        if not authorization or not secrets.compare_digest(authorization, "Bearer " + token):
            raise HTTPException(status_code=401, detail="Unauthorized.")
        if model is None:
            raise HTTPException(status_code=503, detail="Model is unavailable.")
        if not file.filename or file.content_type not in ("image/jpeg", "image/png"):
            raise HTTPException(status_code=400, detail="A JPEG or PNG image is required.")

        contents = await file.read(MAX_UPLOAD_BYTES + 1)
        if not contents or len(contents) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Image exceeds the permitted size or is empty.")
        try:
            return await run_in_threadpool(predict_image, contents)
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
            raise HTTPException(status_code=400, detail="Invalid or unsupported image.")
        except Exception as exc:
            print("Inference failed:", type(exc).__name__)
            raise HTTPException(status_code=500, detail="Inference failed; no analysis was performed.")
    finally:
        await file.close()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="0.0.0.0", port=int(os.getenv("PORT", "8000")), reload=False)
