# Pulmo AI lightweight inference
This deployment runs the user's original trained H5 model exported as float32 LiteRT, with numerical parity on eight non-clinical test arrays. It does not retrain, quantize, or replace the weights. `AI/convert_lite.py` generates the binary and a verified manifest. A valid artifact is required at startup; failed conversions are not deployed.

Deploy this directory as a separate FastAPI Vercel project; configure a sensitive shared `AI_SERVICE_TOKEN` on both projects. Set the existing Express project's `AI_API_URL` to the secure inference endpoint ending in `/predict` after `/health` returns HTTP 200. This is a research prototype and not clinically validated. Use only authorized de-identified images.
