"""HTTP contract smoke tests. The model stub is for tests only, not inference."""
import io
import os
import sys
import types
import unittest
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

class StubModel:
    def predict(self, array, verbose=0):
        assert array.shape == (1, 224, 224, 3)
        return np.array([[0.3] + [0.0] * 13], dtype=np.float32)

stub_tf = types.SimpleNamespace(
    keras=types.SimpleNamespace(
        models=types.SimpleNamespace(load_model=lambda *args, **kwargs: StubModel())
    )
)
with patch.dict(sys.modules, {"tensorflow": stub_tf}):
    import app as service

def png():
    output = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(output, format="PNG")
    return output.getvalue()

class ServiceContractTests(unittest.TestCase):
    def test_health_and_authentication(self):
        with patch.dict(os.environ, {"AI_SERVICE_TOKEN": ""}), TestClient(service.app) as client:
            self.assertEqual(client.get("/health").status_code, 503)
            self.assertEqual(client.post("/predict", files={"file": ("test.png", png(), "image/png")}).status_code, 503)

        with patch.dict(os.environ, {"AI_SERVICE_TOKEN": "unit-test-key"}), TestClient(service.app) as client:
            self.assertEqual(client.get("/health").status_code, 200)
            self.assertEqual(client.post("/predict", files={"file": ("test.png", png(), "image/png")}).status_code, 401)
            headers = {"Authorization": "Bearer unit-test-key"}
            result = client.post("/predict", files={"file": ("test.png", png(), "image/png")}, headers=headers)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.json()["status"], "Disease Detected")
            self.assertEqual(client.post("/predict", files={"file": ("bad.png", b"not an image", "image/png")}, headers=headers).status_code, 400)
            self.assertEqual(client.post("/predict", files={"file": ("large.png", b"x" * (service.MAX_UPLOAD_BYTES + 1), "image/png")}, headers=headers).status_code, 413)

if __name__ == "__main__":
    unittest.main()
