import numpy as np
import torch
from fastapi.testclient import TestClient
from main import app, build_mesh

client = TestClient(app)


def test_health_endpoint():
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["service"] == "FlagMRI-3D Backend"
    assert "ai_engine" in data
    assert "device" in data
    assert "weights_loaded" in data


def test_accelerator_environment():
    print(f"PyTorch version: {torch.__version__}")
    if torch.cuda.is_available():
        print(f"CUDA device detected: {torch.cuda.get_device_name(0)}")
    else:
        print("No CUDA-compatible device detected (running on CPU).")
    assert torch.__version__ is not None


def test_3d_mesh_reconstruction():
    # Create a synthetic 3D sphere volume
    z, y, x = np.ogrid[:32, :32, :32]
    sphere = ((z - 16) ** 2 + (y - 16) ** 2 + (x - 16) ** 2 <= 10 ** 2).astype(np.float32)

    mesh = build_mesh(
        scalar_vol=sphere,
        level=0.5,
        spacing=(1.0, 1.0, 1.0),
        color_rgba=[218, 150, 145, 255],
    )
    assert mesh is not None
    assert len(mesh.vertices) > 0
    assert len(mesh.faces) > 0